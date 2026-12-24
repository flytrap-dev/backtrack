use crate::capture::engine::{Clip, Engine};
use crate::capture::screen::{screenshot, Source};
use crate::capture::{now, Res, TICKS};
use crate::library::fresh_path;
use crate::settings::Settings;
use crate::sources::{monitor_source, window_exists};
use serde::Serialize;
use std::fs::File;
use std::io::BufWriter;
use std::path::PathBuf;
use std::time::{Duration, Instant};

pub struct Recorder {
    pub settings: Settings,
    window: Option<(isize, String)>,
    engine: Option<Engine>,
    problem: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct Status {
    recording: Option<f64>,
    buffered: f64,
    buffer_bytes: usize,
    dropped: u64,
    active: bool,
    window: Option<String>,
    problem: Option<String>,
}

impl Recorder {
    pub fn new(settings: Settings) -> Self {
        Self { settings, window: None, engine: None, problem: None }
    }

    fn source(&self) -> Source {
        match &self.window {
            Some((handle, _)) => Source::Window(*handle),
            None => monitor_source(&self.settings.monitor),
        }
    }

    pub fn is_recording(&self) -> bool {
        self.engine.as_ref().is_some_and(|engine| engine.recording_since().is_some())
    }

    fn launch(&mut self) {
        self.engine = None;
        self.engine = Some(Engine::start(self.settings.engine(self.source())));
    }

    pub fn restart(&mut self) {
        self.engine = None;
        if self.settings.instant_clips {
            self.launch();
        }
    }

    pub fn check(&mut self) {
        let window_closed = self.window.as_ref().is_some_and(|(handle, _)| !window_exists(*handle));
        if window_closed && !self.is_recording() {
            self.window = None;
            self.restart();
        }
        let Some(error) = self.engine.as_ref().and_then(Engine::error) else { return };
        self.problem = Some(error);
        if !self.is_recording() {
            self.restart();
        }
    }

    pub fn update(&mut self, settings: Settings) -> Res<()> {
        let settings = settings.clean();
        let restart = self.settings.needs_restart(&settings) || self.settings.instant_clips != settings.instant_clips;
        if restart && self.is_recording() {
            return Err("Stop recording before changing capture settings".into());
        }
        settings.save()?;
        self.settings = settings;
        if restart {
            self.problem = None;
            self.restart();
        }
        Ok(())
    }

    pub fn choose_window(&mut self, window: Option<(isize, String)>) -> Res<()> {
        if self.is_recording() {
            return Err("Stop recording before changing what is captured".into());
        }
        self.window = window;
        self.restart();
        Ok(())
    }

    pub fn start(&mut self) -> Res<()> {
        if self.engine.is_none() {
            self.launch();
        }
        let path = fresh_path(&self.settings.folder, "Recording", "mp4")?;
        let engine = self.engine.as_ref().ok_or("Capture did not start")?;
        let waiting = Instant::now();
        while !engine.ready() || (self.settings.system_audio && waiting.elapsed() < Duration::from_millis(250)) {
            if let Some(error) = engine.error() {
                self.engine = None;
                return Err(error);
            }
            if waiting.elapsed() > Duration::from_secs(4) {
                self.engine = None;
                return Err("Nothing arrived from that screen or window. Pick another source.".into());
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        engine.start_recording(path)?;
        self.problem = None;
        Ok(())
    }

    pub fn stop(&mut self) -> Res<PathBuf> {
        let result = self.engine.as_ref().ok_or("Nothing is being recorded")?.stop_recording();
        if !self.settings.instant_clips {
            self.engine = None;
        }
        result.map(|(path, _)| path)
    }

    pub fn clip(&self) -> Res<(Clip, PathBuf)> {
        if !self.settings.instant_clips {
            return Err("Turn on instant clips first".into());
        }
        let engine = self.engine.as_ref().ok_or("Capture is still starting")?;
        let path = fresh_path(&self.settings.folder, "Clip", "mp4")?;
        Ok((engine.clip(self.settings.clip_seconds)?, path))
    }

    pub fn still(&self) -> Res<PathBuf> {
        let (source, cursor) = (self.source(), self.settings.cursor);
        let (pixels, width, height) = std::thread::spawn(move || screenshot(source, cursor))
            .join()
            .map_err(|_| "Could not take the screenshot")??;
        let path = fresh_path(&self.settings.folder, "Screenshot", "png")?;
        let file = File::create(&path).map_err(|error| error.to_string())?;
        let mut encoder = png::Encoder::new(BufWriter::new(file), width, height);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_compression(png::Compression::Fast);
        encoder
            .write_header()
            .and_then(|mut writer| writer.write_image_data(&pixels))
            .map_err(|error| error.to_string())?;
        Ok(path)
    }

    pub fn status(&self) -> Status {
        let (buffered, buffer_bytes, dropped) = self.engine.as_ref().map_or((0.0, 0, 0), Engine::buffer);
        let started = self.engine.as_ref().and_then(Engine::recording_since);
        Status {
            recording: started.map(|time| (now() - time) as f64 / TICKS as f64),
            buffered: if self.settings.instant_clips { buffered.min(self.settings.clip_seconds as f64) } else { 0.0 },
            buffer_bytes,
            dropped,
            active: self.engine.is_some(),
            window: self.window.as_ref().map(|(_, title)| title.clone()),
            problem: self.problem.clone(),
        }
    }

    pub fn shut_down(&mut self) {
        self.engine = None;
    }
}
