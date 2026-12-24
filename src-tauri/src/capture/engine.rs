use super::audio::{self, AudioFormat, AudioSettings};
use super::encoder::{VideoEncoder, VideoSettings};
use super::mux::Mp4Writer;
use super::priority::{prepare_process, RealTime};
use super::screen::{Converter, Frame, Gpu, Screen, Source};
use super::{now, Packet, Res, TICKS};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;
use windows::Win32::Graphics::Direct3D11::ID3D11Texture2D;
use windows::Win32::Media::MediaFoundation::{IMFMediaType, MFShutdown, MFStartup, MFSTARTUP_LITE, MF_VERSION};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

const IDLE_REPEAT: i64 = TICKS / 4;
const ENCODER_POLL: i64 = TICKS / 2000;
const MOST_WAITING: usize = 6;
const GOP_MARGIN: i64 = 3 * TICKS;

#[derive(Clone, Copy)]
pub struct Settings {
    pub source: Source,
    pub max_height: u32,
    pub fps: u32,
    pub bitrate: u32,
    pub cursor: bool,
    pub audio: AudioSettings,
    pub buffer_seconds: u32,
}

enum Job {
    Video(Packet),
    Audio(Packet),
    Finish,
}

struct Recording {
    jobs: mpsc::Sender<Job>,
    writer: JoinHandle<Res<i64>>,
    path: PathBuf,
    started: i64,
}

#[derive(Clone)]
struct VideoFormat(IMFMediaType);
unsafe impl Send for VideoFormat {}

#[derive(Default)]
struct Shared {
    video: VecDeque<Packet>,
    audio: VecDeque<Packet>,
    video_format: Option<VideoFormat>,
    audio_format: Option<AudioFormat>,
    recording: Option<Recording>,
    error: Option<String>,
    dropped: u64,
}

impl Shared {
    fn trim(&mut self, keep: i64) {
        let Some(newest) = self.video.back().map(|packet| packet.time) else { return };
        let oldest = newest - keep - GOP_MARGIN;
        while let Some(next_key) = self.video.iter().skip(1).position(|packet| packet.key) {
            if self.video[next_key + 1].time > oldest {
                break;
            }
            self.video.drain(..=next_key);
        }
        let start = self.video.front().map_or(oldest, |packet| packet.time);
        while self.audio.front().is_some_and(|packet| packet.time < start) {
            self.audio.pop_front();
        }
    }

    fn since(&self, start: i64) -> Option<(Vec<Packet>, Vec<Packet>)> {
        let first = self
            .video
            .iter()
            .rposition(|packet| packet.key && packet.time <= start)
            .or_else(|| self.video.iter().position(|packet| packet.key))?;
        let video: Vec<Packet> = self.video.iter().skip(first).cloned().collect();
        let begin = video[0].time;
        let audio = self.audio.iter().filter(|packet| packet.time >= begin).cloned().collect();
        Some((video, audio))
    }

    fn formats(&self) -> Res<(VideoFormat, Option<AudioFormat>)> {
        let video = self.video_format.clone().ok_or("Capture is still starting")?;
        Ok((video, self.audio_format.as_ref().map(|format| AudioFormat(format.0.clone()))))
    }
}

pub struct Engine {
    shared: Arc<Mutex<Shared>>,
    stop: Arc<AtomicBool>,
    threads: Vec<JoinHandle<()>>,
}

struct Runtime;

impl Runtime {
    fn start() -> Self {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let _ = MFStartup(MF_VERSION, MFSTARTUP_LITE);
        }
        Self
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
            CoUninitialize();
        }
    }
}

pub struct Clip {
    video: Vec<Packet>,
    audio: Vec<Packet>,
    formats: (VideoFormat, Option<AudioFormat>),
}

impl Clip {
    pub fn save(self, path: &Path) -> Res<i64> {
        let path = path.to_path_buf();
        std::thread::spawn(move || {
            let clip = self;
            let _runtime = Runtime::start();
            let (video_format, audio_format) = &clip.formats;
            let audio_type = audio_format.as_ref().map(|format| &format.0);
            let mut writer = Mp4Writer::create(&path, &video_format.0, audio_type, clip.video[0].time)?;
            let mut sound = clip.audio.iter().peekable();
            for packet in &clip.video {
                while let Some(next) = sound.next_if(|next| next.time <= packet.time) {
                    writer.audio(next)?;
                }
                writer.video(packet)?;
            }
            for packet in sound {
                writer.audio(packet)?;
            }
            writer.finish()
        })
        .join()
        .map_err(|_| "Saving the clip failed")?
    }
}

fn lock(shared: &Mutex<Shared>) -> MutexGuard<'_, Shared> {
    shared.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn even(value: f64) -> u32 {
    ((value / 2.0).round() as u32 * 2).max(2)
}

fn output_size((width, height): (u32, u32), max_height: u32) -> (u32, u32) {
    let scale = (max_height as f64 / height as f64).min(1.0);
    (even(width as f64 * scale), even(height as f64 * scale))
}

fn capture_video(settings: Settings, shared: &Mutex<Shared>, stop: &AtomicBool) -> Res<()> {
    let gpu = Gpu::new()?;
    let mut screen = Screen::open(&gpu, settings.source, settings.cursor, settings.fps)?;
    let output = output_size(screen.size(), settings.max_height);
    let mut converter = Converter::new(&gpu, screen.size(), output)?;
    let video = VideoSettings { width: output.0, height: output.1, fps: settings.fps, bitrate: settings.bitrate };
    let mut encoder = VideoEncoder::new(&gpu, &video)?;
    let _real_time = RealTime::video();
    let keep = settings.buffer_seconds as i64 * TICKS;
    let interval = TICKS / settings.fps as i64;
    let mut due = 0;
    let mut pending: Option<Frame> = None;
    let mut last_frame: Option<ID3D11Texture2D> = None;
    let mut last_time = now();
    let mut waiting: VecDeque<(ID3D11Texture2D, i64)> = VecDeque::new();
    while !stop.load(Ordering::Relaxed) {
        let mut packets = Vec::new();
        encoder.pump(&mut |packet| packets.push(packet))?;
        if !packets.is_empty() {
            deliver(shared, &encoder, packets, keep)?;
        }
        while encoder.ready() {
            let Some((texture, time)) = waiting.pop_front() else { break };
            encoder.submit(&texture, time)?;
        }
        pending = screen.latest().or(pending);
        if screen.size() != converter.input_size() {
            converter = Converter::new(&gpu, screen.size(), output)?;
            pending = None;
            continue;
        }
        let current = now();
        if pending.as_ref().is_some_and(|frame| frame.time >= due - interval / 4 || current >= due) {
            let Some(frame) = pending.take() else { continue };
            let arrived = if frame.time >= due - interval / 4 { frame.time } else { current };
            let time = arrived.max(last_time + interval / 4);
            due = due.max(time - interval / 3) + interval;
            let converted = converter.convert(&frame.texture)?;
            last_frame = Some(converted.clone());
            waiting.push_back((converted, time));
            if waiting.len() > MOST_WAITING {
                waiting.pop_front();
                lock(shared).dropped += 1;
            }
            last_time = time;
        } else if current - last_time >= IDLE_REPEAT && waiting.is_empty() {
            waiting.extend(last_frame.clone().map(|texture| (texture, current)));
            last_time = current;
        } else if !waiting.is_empty() {
            std::thread::sleep(ticks(ENCODER_POLL));
        } else if pending.is_some() {
            std::thread::sleep(ticks((due - current).clamp(ENCODER_POLL, interval)));
        } else {
            screen.wait(ticks(interval * 2));
        }
    }
    Ok(())
}

fn ticks(count: i64) -> Duration {
    Duration::from_nanos(count.max(0) as u64 * 100)
}

fn deliver(shared: &Mutex<Shared>, encoder: &VideoEncoder, packets: Vec<Packet>, keep: i64) -> Res<()> {
    let mut state = lock(shared);
    if state.video_format.is_none() {
        state.video_format = Some(VideoFormat(encoder.media_type()?));
    }
    for packet in packets {
        if let Some(recording) = &state.recording {
            let _ = recording.jobs.send(Job::Video(packet.clone()));
        }
        state.video.push_back(packet);
    }
    state.trim(keep);
    Ok(())
}

impl Engine {
    pub fn start(settings: Settings) -> Self {
        prepare_process();
        let shared = Arc::new(Mutex::new(Shared::default()));
        let stop = Arc::new(AtomicBool::new(false));
        let mut threads = Vec::new();
        let (state, halt) = (shared.clone(), stop.clone());
        threads.push(std::thread::spawn(move || {
            let _runtime = Runtime::start();
            if let Err(error) = capture_video(settings, &state, &halt) {
                lock(&state).error = Some(error);
            }
        }));
        if settings.audio.system || settings.audio.microphone {
            let (state, halt) = (shared.clone(), stop.clone());
            threads.push(std::thread::spawn(move || {
                let _runtime = Runtime::start();
                let _real_time = RealTime::audio();
                let result = audio::run(
                    settings.audio,
                    &halt,
                    |format| lock(&state).audio_format = Some(format),
                    |packet| {
                        let mut state = lock(&state);
                        if let Some(recording) = &state.recording {
                            let _ = recording.jobs.send(Job::Audio(packet.clone()));
                        }
                        state.audio.push_back(packet);
                    },
                );
                if let Err(error) = result {
                    lock(&state).error = Some(error);
                }
            }));
        }
        Self { shared, stop, threads }
    }

    pub fn error(&self) -> Option<String> {
        lock(&self.shared).error.clone()
    }

    pub fn ready(&self) -> bool {
        lock(&self.shared).video_format.is_some()
    }

    pub fn recording_since(&self) -> Option<i64> {
        lock(&self.shared).recording.as_ref().map(|recording| recording.started)
    }

    pub fn buffer(&self) -> (f64, usize, u64) {
        let state = lock(&self.shared);
        let seconds = match (state.video.front(), state.video.back()) {
            (Some(first), Some(last)) => (last.time - first.time) as f64 / TICKS as f64,
            _ => 0.0,
        };
        let bytes = state.video.iter().chain(&state.audio).map(|packet| packet.data.len()).sum();
        (seconds, bytes, state.dropped)
    }

    pub fn clip(&self, seconds: u32) -> Res<Clip> {
        let state = lock(&self.shared);
        let (video, audio) = state
            .since(now() - seconds as i64 * TICKS)
            .ok_or("Nothing has been captured yet")?;
        Ok(Clip { video, audio, formats: state.formats()? })
    }

    pub fn start_recording(&self, path: PathBuf) -> Res<()> {
        let mut state = lock(&self.shared);
        if state.recording.is_some() {
            return Err("Already recording".into());
        }
        let (video_format, audio_format) = state.formats()?;
        let (video, audio) = state.since(now()).ok_or("Capture is still starting")?;
        let (jobs, queue) = mpsc::channel();
        let begin = video[0].time;
        for packet in video {
            let _ = jobs.send(Job::Video(packet));
        }
        for packet in audio {
            let _ = jobs.send(Job::Audio(packet));
        }
        let target = path.clone();
        let writer = std::thread::spawn(move || {
            let _runtime = Runtime::start();
            let (video_format, audio_format) = (video_format, audio_format);
            let audio_type = audio_format.as_ref().map(|format| &format.0);
            let mut writer = Mp4Writer::create(&target, &video_format.0, audio_type, begin)?;
            let mut problem = None;
            for job in queue {
                let result = match job {
                    Job::Video(packet) => writer.video(&packet),
                    Job::Audio(packet) => writer.audio(&packet),
                    Job::Finish => break,
                };
                if let Err(error) = result {
                    problem = Some(error);
                    break;
                }
            }
            let end = writer.finish()?;
            problem.map_or(Ok(end), Err)
        });
        state.recording = Some(Recording { jobs, writer, path, started: now() });
        Ok(())
    }

    pub fn stop_recording(&self) -> Res<(PathBuf, i64)> {
        let recording = lock(&self.shared).recording.take().ok_or("Nothing is being recorded")?;
        let _ = recording.jobs.send(Job::Finish);
        let length = recording.writer.join().map_err(|_| "The recording failed to save")??;
        Ok((recording.path, length))
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.stop_recording();
        self.stop.store(true, Ordering::Relaxed);
        for thread in self.threads.drain(..) {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTOPRIMARY};

    fn packet(seconds: f64, key: bool) -> Packet {
        Packet { data: vec![0; 4].into(), time: (seconds * TICKS as f64) as i64, duration: 1, key }
    }

    #[test]
    fn buffer_always_starts_on_a_keyframe_and_stays_bounded() {
        let mut shared = Shared::default();
        for index in 0..600 {
            shared.video.push_back(packet(index as f64 / 10.0, index % 20 == 0));
            shared.audio.push_back(packet(index as f64 / 10.0, true));
            shared.trim(10 * TICKS);
        }
        let length = shared.video.back().unwrap().time - shared.video.front().unwrap().time;
        assert!(shared.video.front().unwrap().key);
        assert!(length >= 10 * TICKS && length <= 16 * TICKS);
        let (video, audio) = shared.since(shared.video.back().unwrap().time - 5 * TICKS).unwrap();
        assert!(video[0].key && audio[0].time >= video[0].time);
    }

    #[test]
    fn output_is_even_and_never_upscaled() {
        assert_eq!(output_size((1920, 1080), 2160), (1920, 1080));
        assert_eq!(output_size((2560, 1440), 1080), (1920, 1080));
        assert_eq!(output_size((801, 601), 1080), (802, 602));
    }

    #[test]
    #[ignore]
    fn records_the_real_screen() {
        let folder = PathBuf::from(std::env::var("BACKTRACK_TEST_DIR").unwrap());
        let monitor = unsafe { MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY) };
        let engine = Engine::start(Settings {
            source: Source::Monitor(monitor.0 as isize),
            max_height: 1080,
            fps: 60,
            bitrate: 20_000_000,
            cursor: true,
            audio: AudioSettings { system: true, microphone: false, system_volume: 1.0, microphone_volume: 1.0 },
            buffer_seconds: 5,
        });
        std::thread::sleep(Duration::from_secs(3));
        assert_eq!(engine.error(), None);
        engine.start_recording(folder.join("recording.mp4")).unwrap();
        std::thread::sleep(Duration::from_secs(5));
        let clip = engine.clip(4).unwrap().save(&folder.join("clip.mp4")).unwrap();
        let (_, recorded) = engine.stop_recording().unwrap();
        println!("clip {:.2}s recording {:.2}s buffer {:?}", clip as f64 / 1e7, recorded as f64 / 1e7, engine.buffer());
        assert_eq!(engine.error(), None);
    }

    #[test]
    #[ignore]
    fn measures_pacing_without_saving() {
        let monitor = unsafe { MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY) };
        let engine = Engine::start(Settings {
            source: Source::Monitor(monitor.0 as isize),
            max_height: 1080,
            fps: 120,
            bitrate: 20_000_000,
            cursor: true,
            audio: AudioSettings { system: false, microphone: false, system_volume: 1.0, microphone_volume: 1.0 },
            buffer_seconds: 20,
        });
        std::thread::sleep(Duration::from_secs(9));
        assert_eq!(engine.error(), None);
        let state = lock(&engine.shared);
        let times: Vec<i64> = state.video.iter().map(|packet| packet.time).collect();
        let mut gaps: Vec<f64> = times.windows(2).skip(times.len().min(61) / 2).map(|pair| (pair[1] - pair[0]) as f64 / 1e4).collect();
        gaps.sort_by(f64::total_cmp);
        println!(
            "PACING frames {} last {:.0}ms ago fps {:.1} p99 {:.1}ms longest {:.1}ms over25ms {} dropped {}",
            times.len(),
            (now() - times[times.len() - 1]) as f64 / 1e4,
            1000.0 * gaps.len() as f64 / gaps.iter().sum::<f64>(),
            gaps[gaps.len() * 99 / 100],
            gaps[gaps.len() - 1],
            gaps.iter().filter(|gap| **gap > 25.0).count(),
            state.dropped
        );
    }
}
