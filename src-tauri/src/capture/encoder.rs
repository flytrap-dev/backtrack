use super::screen::Gpu;
use super::{explain, Packet, Res, TICKS};
use std::mem::ManuallyDrop;
use windows::core::{Interface, GUID};
use windows::Win32::Graphics::Direct3D11::ID3D11Texture2D;
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Variant::VARIANT;

const HIGH_PROFILE: u32 = 100;
const KEYFRAME_SECONDS: i64 = 2;

#[derive(Clone, Copy, Debug)]
pub struct VideoSettings {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub bitrate: u32,
}

pub struct VideoEncoder {
    transform: IMFTransform,
    events: IMFMediaEventGenerator,
    codec: Option<ICodecAPI>,
    _manager: IMFDXGIDeviceManager,
    credits: usize,
    last_key: i64,
    frame_time: i64,
}

fn pair(high: u32, low: u32) -> u64 {
    ((high as u64) << 32) | low as u64
}

fn output_type(settings: &VideoSettings) -> windows::core::Result<IMFMediaType> {
    unsafe {
        let kind = MFCreateMediaType()?;
        kind.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        kind.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
        kind.SetUINT32(&MF_MT_AVG_BITRATE, settings.bitrate)?;
        kind.SetUINT32(&MF_MT_MPEG2_PROFILE, HIGH_PROFILE)?;
        describe_picture(&kind, settings)?;
        Ok(kind)
    }
}

fn describe_picture(kind: &IMFMediaType, settings: &VideoSettings) -> windows::core::Result<()> {
    unsafe {
        kind.SetUINT64(&MF_MT_FRAME_SIZE, pair(settings.width, settings.height))?;
        kind.SetUINT64(&MF_MT_FRAME_RATE, pair(settings.fps, 1))?;
        kind.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pair(1, 1))?;
        kind.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        kind.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
        kind.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
        kind.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
        kind.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)
    }
}

fn hardware_encoders() -> Res<Vec<IMFActivate>> {
    let input = MFT_REGISTER_TYPE_INFO { guidMajorType: MFMediaType_Video, guidSubtype: MFVideoFormat_NV12 };
    let output = MFT_REGISTER_TYPE_INFO { guidMajorType: MFMediaType_Video, guidSubtype: MFVideoFormat_H264 };
    let mut list = std::ptr::null_mut();
    let mut count = 0;
    unsafe {
        MFTEnumEx(
            MFT_CATEGORY_VIDEO_ENCODER,
            MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER,
            Some(&input),
            Some(&output),
            &mut list,
            &mut count,
        )
        .map_err(explain("Could not list video encoders"))?;
        let found = (0..count as usize).filter_map(|index| (*list.add(index)).take()).collect();
        CoTaskMemFree(Some(list as _));
        Ok(found)
    }
}

fn start(activate: &IMFActivate, manager: &IMFDXGIDeviceManager, settings: &VideoSettings) -> windows::core::Result<(IMFTransform, Option<ICodecAPI>)> {
    unsafe {
        let transform: IMFTransform = activate.ActivateObject()?;
        transform.GetAttributes()?.SetUINT32(&MF_TRANSFORM_ASYNC_UNLOCK, 1)?;
        transform.ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, manager.as_raw() as usize)?;
        let codec: Option<ICodecAPI> = transform.cast().ok();
        if let Some(codec) = &codec {
            let set = |id: &GUID, value: VARIANT| {
                let _ = codec.SetValue(id, &value);
            };
            set(&CODECAPI_AVEncCommonRateControlMode, (eAVEncCommonRateControlMode_PeakConstrainedVBR.0 as u32).into());
            set(&CODECAPI_AVEncCommonMeanBitRate, settings.bitrate.into());
            set(&CODECAPI_AVEncCommonMaxBitRate, (settings.bitrate / 2 * 3).into());
            set(&CODECAPI_AVLowLatencyMode, true.into());
            set(&CODECAPI_AVEncMPVDefaultBPictureCount, 0u32.into());
            set(&CODECAPI_AVEncMPVGOPSize, (settings.fps * KEYFRAME_SECONDS as u32).into());
        }
        transform.SetOutputType(0, &output_type(settings)?, 0)?;
        let input = MFCreateMediaType()?;
        input.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        input.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)?;
        describe_picture(&input, settings)?;
        transform.SetInputType(0, &input, 0)?;
        transform.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
        transform.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
        Ok((transform, codec))
    }
}

pub fn read_sample(sample: &IMFSample) -> windows::core::Result<Vec<u8>> {
    unsafe {
        let buffer = sample.ConvertToContiguousBuffer()?;
        let mut data = std::ptr::null_mut();
        let mut length = 0;
        buffer.Lock(&mut data, None, Some(&mut length))?;
        let bytes = std::slice::from_raw_parts(data, length as usize).to_vec();
        buffer.Unlock()?;
        Ok(bytes)
    }
}

impl VideoEncoder {
    pub fn new(gpu: &Gpu, settings: &VideoSettings) -> Res<Self> {
        let step = "Could not start the video encoder";
        let mut token = 0;
        let mut manager = None;
        unsafe { MFCreateDXGIDeviceManager(&mut token, &mut manager) }.map_err(explain(step))?;
        let manager = manager.ok_or(step)?;
        unsafe { manager.ResetDevice(&gpu.device, token) }.map_err(explain(step))?;
        let mut problem = "This PC has no hardware H.264 encoder".to_string();
        for activate in hardware_encoders()? {
            match start(&activate, &manager, settings) {
                Ok((transform, codec)) => {
                    let events = transform.cast().map_err(explain(step))?;
                    return Ok(Self {
                        transform,
                        events,
                        codec,
                        _manager: manager,
                        credits: 0,
                        last_key: i64::MIN / 2,
                        frame_time: TICKS / settings.fps as i64,
                    });
                }
                Err(error) => problem = explain(step)(error),
            }
        }
        Err(problem)
    }

    pub fn media_type(&self) -> Res<IMFMediaType> {
        unsafe { self.transform.GetOutputCurrentType(0) }.map_err(explain("Encoder format"))
    }

    pub fn ready(&self) -> bool {
        self.credits > 0
    }

    pub fn submit(&mut self, texture: &ID3D11Texture2D, time: i64) -> Res<()> {
        let step = "Could not encode a frame";
        unsafe {
            if time - self.last_key >= KEYFRAME_SECONDS * TICKS {
                if let Some(codec) = &self.codec {
                    let _ = codec.SetValue(&CODECAPI_AVEncVideoForceKeyFrame, &1u32.into());
                }
                self.last_key = time;
            }
            let buffer = MFCreateDXGISurfaceBuffer(&ID3D11Texture2D::IID, texture, 0, false).map_err(explain(step))?;
            let length = buffer.cast::<IMF2DBuffer>().and_then(|b| b.GetContiguousLength()).map_err(explain(step))?;
            buffer.SetCurrentLength(length).map_err(explain(step))?;
            let sample = MFCreateSample().map_err(explain(step))?;
            sample.AddBuffer(&buffer).map_err(explain(step))?;
            sample.SetSampleTime(time).map_err(explain(step))?;
            sample.SetSampleDuration(self.frame_time).map_err(explain(step))?;
            self.transform.ProcessInput(0, &sample, 0).map_err(explain(step))?;
        }
        self.credits -= 1;
        Ok(())
    }

    pub fn pump(&mut self, on_packet: &mut dyn FnMut(Packet)) -> Res<()> {
        loop {
            let event = match unsafe { self.events.GetEvent(MF_EVENT_FLAG_NO_WAIT) } {
                Ok(event) => event,
                Err(error) if error.code() == MF_E_NO_EVENTS_AVAILABLE => return Ok(()),
                Err(error) => return Err(explain("The video encoder stopped")(error)),
            };
            let kind = unsafe { event.GetType() }.map_err(explain("Encoder event"))?;
            if kind == METransformNeedInput.0 as u32 {
                self.credits += 1;
            } else if kind == METransformHaveOutput.0 as u32 {
                if let Some(packet) = self.take_output()? {
                    on_packet(packet);
                }
            }
        }
    }

    fn take_output(&mut self) -> Res<Option<Packet>> {
        let step = "Could not read encoded video";
        let mut output = [MFT_OUTPUT_DATA_BUFFER::default()];
        let mut status = 0;
        let result = unsafe { self.transform.ProcessOutput(0, &mut output, &mut status) };
        let [mut buffer] = output;
        let sample = unsafe { ManuallyDrop::take(&mut buffer.pSample) };
        drop(unsafe { ManuallyDrop::take(&mut buffer.pEvents) });
        match result {
            Err(error) if error.code() == MF_E_TRANSFORM_STREAM_CHANGE => unsafe {
                let kind = self.transform.GetOutputAvailableType(0, 0).map_err(explain(step))?;
                self.transform.SetOutputType(0, &kind, 0).map_err(explain(step))?;
                return Ok(None);
            },
            Err(error) => return Err(explain(step)(error)),
            Ok(()) => {}
        }
        let Some(sample) = sample else { return Ok(None) };
        let data = read_sample(&sample).map_err(explain(step))?;
        unsafe {
            Ok(Some(Packet {
                data: data.into(),
                time: sample.GetSampleTime().map_err(explain(step))?,
                duration: self.frame_time,
                key: sample.GetUINT32(&MFSampleExtension_CleanPoint).unwrap_or(0) == 1,
            }))
        }
    }
}

impl Drop for VideoEncoder {
    fn drop(&mut self) {
        unsafe {
            let _ = self.transform.ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING, 0);
            let _ = self.transform.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0);
            if let Ok(shutdown) = self.transform.cast::<IMFShutdown>() {
                let _ = shutdown.Shutdown();
            }
        }
    }
}
