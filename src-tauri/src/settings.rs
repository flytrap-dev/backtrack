use crate::capture::audio::AudioSettings;
use crate::capture::engine;
use crate::capture::screen::Source;
use crate::capture::Res;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Hotkeys {
    pub clip: String,
    pub record: String,
    pub screenshot: String,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub folder: PathBuf,
    pub monitor: String,
    pub height: u32,
    pub fps: u32,
    pub megabits: u32,
    pub cursor: bool,
    pub system_audio: bool,
    pub microphone: bool,
    pub system_volume: f32,
    pub microphone_volume: f32,
    pub instant_clips: bool,
    pub clip_seconds: u32,
    pub sounds: bool,
    pub hotkeys: Hotkeys,
    pub welcomed: bool,
}

impl Default for Settings {
    fn default() -> Self {
        let videos = PathBuf::from(std::env::var("USERPROFILE").unwrap_or_default()).join("Videos");
        Self {
            folder: videos.join("Backtrack"),
            monitor: String::new(),
            height: 1080,
            fps: 60,
            megabits: 20,
            cursor: true,
            system_audio: true,
            microphone: false,
            system_volume: 1.0,
            microphone_volume: 1.0,
            instant_clips: false,
            clip_seconds: 30,
            sounds: true,
            hotkeys: Hotkeys {
                clip: "Alt+F8".into(),
                record: "Alt+F7".into(),
                screenshot: "Alt+F6".into(),
            },
            welcomed: false,
        }
    }
}

pub fn data_folder() -> PathBuf {
    PathBuf::from(std::env::var("APPDATA").unwrap_or_default()).join("app.backtrack.desktop")
}

impl Settings {
    pub fn load() -> Self {
        fs::read_to_string(data_folder().join("settings.json"))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn save(&self) -> Res<()> {
        let folder = data_folder();
        fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
        let text = serde_json::to_string_pretty(self).map_err(|error| error.to_string())?;
        let temporary = folder.join("settings.tmp");
        fs::write(&temporary, text)
            .and_then(|_| fs::rename(&temporary, folder.join("settings.json")))
            .map_err(|error| format!("Could not save settings: {error}"))
    }

    pub fn clean(mut self) -> Self {
        self.height = self.height.clamp(480, 4320);
        self.fps = self.fps.clamp(15, 240);
        self.megabits = self.megabits.clamp(2, 150);
        self.clip_seconds = self.clip_seconds.clamp(5, 300);
        self.system_volume = self.system_volume.clamp(0.0, 2.0);
        self.microphone_volume = self.microphone_volume.clamp(0.0, 2.0);
        self
    }

    pub fn needs_restart(&self, other: &Self) -> bool {
        let capture = |s: &Self| {
            (s.monitor.clone(), s.height, s.fps, s.megabits, s.cursor, s.system_audio, s.microphone, s.clip_seconds)
        };
        capture(self) != capture(other)
            || self.system_volume != other.system_volume
            || self.microphone_volume != other.microphone_volume
    }

    pub fn engine(&self, source: Source) -> engine::Settings {
        engine::Settings {
            source,
            max_height: self.height,
            fps: self.fps,
            bitrate: self.megabits * 1_000_000,
            cursor: self.cursor,
            audio: AudioSettings {
                system: self.system_audio,
                microphone: self.microphone,
                system_volume: self.system_volume,
                microphone_volume: self.microphone_volume,
            },
            buffer_seconds: if self.instant_clips { self.clip_seconds } else { 1 },
        }
    }
}
