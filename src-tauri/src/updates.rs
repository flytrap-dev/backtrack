use crate::capture::{now, Res};
use crate::library::Export;
use crate::App;
use serde::Serialize;
use std::fs::{File, OpenOptions};
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use windows::core::{w, HSTRING};
use windows::Win32::Storage::FileSystem::FILE_SHARE_READ;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const FOLDER_PREFIX: &str = "backtrack-update";
const LARGEST_SHELL_ERROR: isize = 32;

#[derive(Default)]
pub struct Updates {
    found: Mutex<Option<Update>>,
    requested: AtomicBool,
}

#[derive(Serialize)]
pub struct Offer {
    version: String,
    notes: String,
}

impl Updates {
    fn found(&self) -> MutexGuard<'_, Option<Update>> {
        self.found.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn request(&self) {
        self.requested.store(true, Ordering::Relaxed);
    }

    pub fn take_request(&self) -> bool {
        self.requested.swap(false, Ordering::Relaxed)
    }
}

pub async fn check(app: &AppHandle) -> Res<Option<Offer>> {
    let explain = |error: tauri_plugin_updater::Error| format!("Could not check for updates: {error}");
    let found = app.updater().map_err(explain)?.check().await.map_err(explain)?;
    let offer = found.as_ref().map(|update| Offer {
        version: update.version.clone(),
        notes: update.body.clone().unwrap_or_default(),
    });
    *app.state::<Updates>().found() = found;
    Ok(offer)
}

fn ensure_idle(app: &AppHandle) -> Res<()> {
    if app.state::<App>().recorder().is_recording() {
        return Err("Stop recording before updating".into());
    }
    if app.state::<Export>().is_active() {
        return Err("Wait for the export to finish before updating".into());
    }
    Ok(())
}

struct Setup {
    path: PathBuf,
    _locked: File,
}

fn remove_old_setups(temporary: &Path) {
    for entry in std::fs::read_dir(temporary).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(FOLDER_PREFIX) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

fn store_setup(temporary: &Path, version: &str, data: &[u8]) -> Res<Setup> {
    let explain = |error: std::io::Error| format!("Could not save the update: {error}");
    remove_old_setups(temporary);
    let folder = temporary.join(format!("{FOLDER_PREFIX}{:x}-{:x}", std::process::id(), now()));
    std::fs::create_dir(&folder).map_err(explain)?;
    let path = folder.join(format!("backtrack-{version}-setup.exe"));
    std::fs::write(&path, data).map_err(explain)?;
    let mut locked = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ.0).open(&path).map_err(explain)?;
    let mut stored = Vec::with_capacity(data.len());
    locked.read_to_end(&mut stored).map_err(explain)?;
    if stored != data {
        return Err("The update was changed on disk before it could run. Nothing was installed.".into());
    }
    Ok(Setup { path, _locked: locked })
}

fn run_setup(setup: &Setup) -> Res<()> {
    let result = unsafe {
        ShellExecuteW(None, w!("open"), &HSTRING::from(setup.path.as_path()), w!("/P /R"), None, SW_SHOWNORMAL)
    };
    if result.0 as isize <= LARGEST_SHELL_ERROR {
        return Err("Nothing was changed. Windows needs your permission to install the update.".into());
    }
    Ok(())
}

pub async fn install(app: AppHandle) -> Res<()> {
    ensure_idle(&app)?;
    let update = app.state::<Updates>().found().clone().ok_or("Check for updates first")?;
    let mut received = 0;
    let progress = app.clone();
    let data = update
        .download(
            move |chunk, total| {
                received += chunk as u64;
                let share = total.map(|total| received as f64 / total.max(1) as f64);
                let _ = progress.emit("update-progress", share);
            },
            || {},
        )
        .await
        .map_err(|error| format!("Could not download the update: {error}"))?;
    let finish = move || {
        let state = app.state::<App>();
        let _saving = state.saving();
        ensure_idle(&app)?;
        run_setup(&store_setup(&std::env::temp_dir(), &update.version, &data)?)?;
        state.recorder().shut_down();
        app.exit(0);
        Ok(())
    };
    tauri::async_runtime::spawn_blocking(finish).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stored_setup_cannot_be_swapped() {
        let temporary = std::env::temp_dir().join(format!("backtrack-lock-{}", std::process::id()));
        std::fs::create_dir_all(&temporary).unwrap();
        let first = store_setup(&temporary, "1.0.0", b"signed").unwrap();
        assert_eq!(std::fs::read(&first.path).unwrap(), b"signed");
        assert!(std::fs::write(&first.path, b"swapped").is_err());
        assert!(std::fs::remove_file(&first.path).is_err());
        assert!(std::fs::rename(&first.path, temporary.join("moved.exe")).is_err());
        assert!(std::fs::rename(first.path.parent().unwrap(), temporary.join("moved")).is_err());
        let old = first.path.clone();
        drop(first);
        let second = store_setup(&temporary, "1.0.1", b"newer").unwrap();
        assert!(!old.exists() && second.path.exists());
        drop(second);
        std::fs::remove_dir_all(temporary).unwrap();
    }
}
