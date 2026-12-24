use super::{explain, Packet, Res};
use std::path::Path;
use windows::core::HSTRING;
use windows::Win32::Media::MediaFoundation::*;

pub struct Mp4Writer {
    writer: IMFSinkWriter,
    video: u32,
    audio: Option<u32>,
    start: i64,
    last_video: i64,
    end: i64,
}

impl Mp4Writer {
    pub fn create(path: &Path, video: &IMFMediaType, audio: Option<&IMFMediaType>, start: i64) -> Res<Self> {
        let step = "Could not create the video file";
        unsafe {
            let mut attributes = None;
            MFCreateAttributes(&mut attributes, 2).map_err(explain(step))?;
            let attributes = attributes.ok_or(step)?;
            attributes.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4).map_err(explain(step))?;
            attributes.SetUINT32(&MF_SINK_WRITER_DISABLE_THROTTLING, 1).map_err(explain(step))?;
            let writer = MFCreateSinkWriterFromURL(&HSTRING::from(path), None, &attributes).map_err(explain(step))?;
            let add = |kind: &IMFMediaType| -> windows::core::Result<u32> {
                let index = writer.AddStream(kind)?;
                writer.SetInputMediaType(index, kind, None)?;
                Ok(index)
            };
            let video = add(video).map_err(explain(step))?;
            let audio = audio.map(add).transpose().map_err(explain(step))?;
            writer.BeginWriting().map_err(explain(step))?;
            Ok(Self { writer, video, audio, start, last_video: -1, end: 0 })
        }
    }

    fn write(&self, stream: u32, packet: &Packet, time: i64) -> windows::core::Result<()> {
        unsafe {
            let buffer = MFCreateMemoryBuffer(packet.data.len() as u32)?;
            let mut data = std::ptr::null_mut();
            buffer.Lock(&mut data, None, None)?;
            std::ptr::copy_nonoverlapping(packet.data.as_ptr(), data, packet.data.len());
            buffer.Unlock()?;
            buffer.SetCurrentLength(packet.data.len() as u32)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(time)?;
            sample.SetSampleDuration(packet.duration)?;
            if packet.key {
                sample.SetUINT32(&MFSampleExtension_CleanPoint, 1)?;
            }
            self.writer.WriteSample(stream, &sample)
        }
    }

    pub fn video(&mut self, packet: &Packet) -> Res<()> {
        let time = packet.time - self.start;
        if time <= self.last_video {
            return Ok(());
        }
        self.write(self.video, packet, time).map_err(explain("Could not write video"))?;
        self.last_video = time;
        self.end = self.end.max(time + packet.duration);
        Ok(())
    }

    pub fn audio(&mut self, packet: &Packet) -> Res<()> {
        let time = packet.time - self.start;
        let Some(stream) = self.audio.filter(|_| time >= 0) else { return Ok(()) };
        self.write(stream, packet, time).map_err(explain("Could not write audio"))
    }

    pub fn finish(self) -> Res<i64> {
        unsafe { self.writer.Finalize() }.map_err(explain("Could not finish the video file"))?;
        Ok(self.end)
    }
}
