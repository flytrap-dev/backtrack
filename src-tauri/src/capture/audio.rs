use super::encoder::read_sample;
use super::{explain, now, Packet, Res, TICKS};
use std::collections::VecDeque;
use std::mem::ManuallyDrop;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use windows::Win32::Media::Audio::*;
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::*;

pub const RATE: u32 = 48_000;
const CHANNELS: usize = 2;
const AAC_BYTES_PER_SECOND: u32 = 24_000;
const FRAMES_PER_PACKET: usize = 1024;
const DELAY_FRAMES: i64 = RATE as i64 * 60 / 1000;
const SYNC_TOLERANCE: i64 = RATE as i64 * 25 / 1000;
const MAX_BACKLOG: usize = RATE as usize * CHANNELS / 4;

#[derive(Clone, Copy)]
pub struct AudioSettings {
    pub system: bool,
    pub microphone: bool,
    pub system_volume: f32,
    pub microphone_volume: f32,
}

struct Input {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    samples: VecDeque<f32>,
    volume: f32,
}

impl Input {
    fn open(loopback: bool, volume: f32) -> windows::core::Result<Self> {
        unsafe {
            let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let flow = if loopback { eRender } else { eCapture };
            let client: IAudioClient = devices.GetDefaultAudioEndpoint(flow, eConsole)?.Activate(CLSCTX_ALL, None)?;
            let block = (CHANNELS * 4) as u16;
            let format = WAVEFORMATEX {
                wFormatTag: 3,
                nChannels: CHANNELS as u16,
                nSamplesPerSec: RATE,
                nAvgBytesPerSec: RATE * block as u32,
                nBlockAlign: block,
                wBitsPerSample: 32,
                cbSize: 0,
            };
            let mut flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
            if loopback {
                flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
            }
            client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, TICKS / 5, 0, &format, None)?;
            let capture = client.GetService()?;
            client.Start()?;
            Ok(Self { client, capture, samples: VecDeque::new(), volume })
        }
    }

    fn read(&mut self, start: i64, emitted: i64) -> windows::core::Result<()> {
        unsafe {
            while self.capture.GetNextPacketSize()? > 0 {
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                let mut captured = 0;
                self.capture.GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut captured))?;
                let count = frames as usize * CHANNELS;
                if flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 == 0 {
                    align(&mut self.samples, emitted, (captured as i64 - start) * RATE as i64 / TICKS);
                }
                if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                    self.samples.extend(std::iter::repeat_n(0.0, count));
                } else {
                    let samples = std::slice::from_raw_parts(data as *const f32, count);
                    self.samples.extend(samples.iter().map(|sample| sample * self.volume));
                }
                self.capture.ReleaseBuffer(frames)?;
            }
        }
        if self.samples.len() > MAX_BACKLOG {
            self.samples.drain(..self.samples.len() - MAX_BACKLOG);
        }
        Ok(())
    }
}

fn align(samples: &mut VecDeque<f32>, emitted: i64, position: i64) {
    let tail = emitted + (samples.len() / CHANNELS) as i64;
    let gap = position - tail;
    if gap > SYNC_TOLERANCE && gap < RATE as i64 {
        samples.extend(std::iter::repeat_n(0.0, gap as usize * CHANNELS));
    } else if gap < -SYNC_TOLERANCE && position >= emitted {
        samples.truncate((position - emitted) as usize * CHANNELS);
    }
}

impl Drop for Input {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

struct AacEncoder {
    transform: IMFTransform,
}

impl AacEncoder {
    fn new() -> windows::core::Result<Self> {
        unsafe {
            let transform: IMFTransform = CoCreateInstance(&AACMFTEncoder, None, CLSCTX_INPROC_SERVER)?;
            let describe = |subtype: &windows::core::GUID| -> windows::core::Result<IMFMediaType> {
                let kind = MFCreateMediaType()?;
                kind.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
                kind.SetGUID(&MF_MT_SUBTYPE, subtype)?;
                kind.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
                kind.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE)?;
                kind.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, CHANNELS as u32)?;
                Ok(kind)
            };
            transform.SetInputType(0, &describe(&MFAudioFormat_PCM)?, 0)?;
            let output = describe(&MFAudioFormat_AAC)?;
            output.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, AAC_BYTES_PER_SECOND)?;
            transform.SetOutputType(0, &output, 0)?;
            transform.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
            transform.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
            Ok(Self { transform })
        }
    }

    fn encode(&self, pcm: &[i16], time: i64, on_packet: &mut dyn FnMut(Packet)) -> windows::core::Result<()> {
        unsafe {
            let bytes = std::mem::size_of_val(pcm);
            let buffer = MFCreateMemoryBuffer(bytes as u32)?;
            let mut data = std::ptr::null_mut();
            buffer.Lock(&mut data, None, None)?;
            std::ptr::copy_nonoverlapping(pcm.as_ptr() as *const u8, data, bytes);
            buffer.Unlock()?;
            buffer.SetCurrentLength(bytes as u32)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(time)?;
            sample.SetSampleDuration((pcm.len() / CHANNELS) as i64 * TICKS / RATE as i64)?;
            self.transform.ProcessInput(0, &sample, 0)?;
            loop {
                let target = MFCreateSample()?;
                target.AddBuffer(&MFCreateMemoryBuffer(8192)?)?;
                let mut output = [MFT_OUTPUT_DATA_BUFFER {
                    pSample: ManuallyDrop::new(Some(target)),
                    ..Default::default()
                }];
                let mut status = 0;
                let result = self.transform.ProcessOutput(0, &mut output, &mut status);
                let [mut buffer] = output;
                let encoded = ManuallyDrop::take(&mut buffer.pSample);
                drop(ManuallyDrop::take(&mut buffer.pEvents));
                match (result, encoded) {
                    (Ok(()), Some(encoded)) => on_packet(Packet {
                        data: read_sample(&encoded)?.into(),
                        time: encoded.GetSampleTime()?,
                        duration: encoded.GetSampleDuration()?,
                        key: true,
                    }),
                    (Err(error), _) if error.code() != MF_E_TRANSFORM_NEED_MORE_INPUT => return Err(error),
                    _ => return Ok(()),
                }
            }
        }
    }
}

pub struct AudioFormat(pub IMFMediaType);
unsafe impl Send for AudioFormat {}
unsafe impl Sync for AudioFormat {}

pub fn run(
    settings: AudioSettings,
    stop: &AtomicBool,
    on_format: impl FnOnce(AudioFormat),
    mut on_packet: impl FnMut(Packet),
) -> Res<()> {
    let step = "Could not record audio";
    let encoder = AacEncoder::new().map_err(explain(step))?;
    on_format(AudioFormat(unsafe { encoder.transform.GetOutputCurrentType(0) }.map_err(explain(step))?));
    let wanted = [
        (settings.system, true, settings.system_volume),
        (settings.microphone, false, settings.microphone_volume),
    ];
    let open = || -> Vec<Input> {
        wanted
            .iter()
            .filter(|(enabled, ..)| *enabled)
            .filter_map(|(_, loopback, volume)| Input::open(*loopback, *volume).ok())
            .collect()
    };
    let mut inputs = open();
    let mut last_open = now();
    let expected = wanted.iter().filter(|(enabled, ..)| *enabled).count();
    let start = now();
    let mut emitted: i64 = 0;
    let mut block = vec![0i16; FRAMES_PER_PACKET * CHANNELS];
    while !stop.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(15));
        let lost = inputs.iter_mut().any(|input| input.read(start, emitted).is_err());
        if (lost || inputs.len() < expected) && now() - last_open > 2 * TICKS {
            inputs = open();
            last_open = now();
        }
        let due = (now() - start) * RATE as i64 / TICKS - DELAY_FRAMES;
        while emitted + FRAMES_PER_PACKET as i64 <= due {
            for value in block.iter_mut() {
                let mixed: f32 = inputs.iter_mut().filter_map(|input| input.samples.pop_front()).sum();
                *value = (mixed.clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
            }
            let time = start + emitted * TICKS / RATE as i64;
            encoder.encode(&block, time, &mut on_packet).map_err(explain(step))?;
            emitted += FRAMES_PER_PACKET as i64;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sound_lands_where_it_was_captured() {
        let mut samples = VecDeque::new();
        align(&mut samples, 1000, 1000 + 2400);
        assert_eq!(samples.len(), 2400 * CHANNELS);
        align(&mut samples, 1000, 1000 + 2400 + 100);
        assert_eq!(samples.len(), 2400 * CHANNELS);
        align(&mut samples, 1000, 1000 + 960);
        assert_eq!(samples.len(), 960 * CHANNELS);
        align(&mut samples, 100_000, 90_000);
        assert_eq!(samples.len(), 960 * CHANNELS);
    }
}
