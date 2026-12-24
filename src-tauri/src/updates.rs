use crate::capture::Res;
use crate::library::Export;
use crate::App;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use windows::core::{w, HSTRING};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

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

fn store_setup(version: &str, data: &[u8]) -> Res<PathBuf> {
    let folder = std::env::temp_dir().join("backtrack-update");
    let _ = std::fs::remove_dir_all(&folder);
    let path = folder.join(format!("backtrack-{version}-setup.exe"));
    std::fs::create_dir_all(&folder)
        .and_then(|_| std::fs::write(&path, data))
        .map_err(|error| format!("Could not save the update: {error}"))?;
    Ok(path)
}

fn run_setup(path: &Path) -> Res<()> {
    let result = unsafe {
        ShellExecuteW(None, w!("open"), &HSTRING::from(path), w!("/P /R"), None, SW_SHOWNORMAL)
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
        run_setup(&store_setup(&update.version, &data)?)?;
        state.recorder().shut_down();
        app.exit(0);
        Ok(())
    };
    tauri::async_runtime::spawn_blocking(finish).await.map_err(|error| error.to_string())?
}
