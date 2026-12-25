mod capture;
mod library;
mod recorder;
mod settings;
mod sound;
mod sources;
mod updates;

use capture::Res;
use library::{Export, Item};
use recorder::{Recorder, Status};
use settings::{Hotkeys, Settings};
use sound::Cue;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use updates::{Offer, Updates};

struct App {
    recorder: Mutex<Recorder>,
    saving: Mutex<()>,
}

impl App {
    fn recorder(&self) -> MutexGuard<'_, Recorder> {
        self.recorder.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn saving(&self) -> MutexGuard<'_, ()> {
        self.saving.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[derive(Clone, Copy)]
enum Action {
    Clip,
    Record,
    Screenshot,
}

fn save_clip_now(app: &AppHandle, state: &App) -> Res<PathBuf> {
    let _saving = state.saving();
    let recorder = state.recorder();
    let (clip, path) = recorder.clip()?;
    let sounds = recorder.settings.sounds;
    drop(recorder);
    clip.save(&path)?;
    if sounds {
        sound::play(Cue::Saved);
    }
    let _ = app.emit("library", Some(&path));
    Ok(path)
}

fn toggle_record(recorder: &mut Recorder) -> Res<(Option<PathBuf>, Cue)> {
    if recorder.is_recording() {
        return Ok((Some(recorder.stop()?), Cue::Stopped));
    }
    recorder.start()?;
    Ok((None, Cue::Started))
}

fn perform(app: &AppHandle, action: Action) -> Res<Option<PathBuf>> {
    let state = app.state::<App>();
    let (saved, cue) = match action {
        Action::Clip => return save_clip_now(app, &state).map(Some),
        Action::Screenshot => (Some(state.recorder().still()?), Cue::Saved),
        Action::Record => toggle_record(&mut state.recorder())?,
    };
    let recorder = state.recorder();
    if recorder.settings.sounds {
        sound::play(cue);
    }
    let _ = app.emit("status", recorder.status());
    drop(recorder);
    if saved.is_some() {
        let _ = app.emit("library", &saved);
    }
    Ok(saved)
}

fn perform_in_background(app: &AppHandle, action: Action) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(error) = perform(&app, action) {
            let _ = app.emit("problem", error);
        }
    });
}

fn parse(keys: &str) -> Res<Shortcut> {
    keys.parse().map_err(|_| format!("{keys} is not a usable shortcut"))
}

fn register_hotkeys(app: &AppHandle, hotkeys: &Hotkeys) -> Res<()> {
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();
    let wanted = [
        (&hotkeys.clip, Action::Clip),
        (&hotkeys.record, Action::Record),
        (&hotkeys.screenshot, Action::Screenshot),
    ];
    let mut taken = Vec::new();
    for (keys, action) in wanted {
        if keys.is_empty() {
            continue;
        }
        let result = manager.on_shortcut(parse(keys)?, move |app, _, event| {
            if event.state == ShortcutState::Pressed {
                perform_in_background(app, action);
            }
        });
        if result.is_err() {
            taken.push(keys.replace("Key", "").replace("Digit", ""));
        }
    }
    if taken.is_empty() {
        return Ok(());
    }
    Err(format!("{} is already used by another app. Pick a different shortcut.", taken.join(" and ")))
}

fn allow_library(app: &AppHandle, folder: &Path) {
    let _ = std::fs::create_dir_all(folder);
    let _ = app.asset_protocol_scope().allow_directory(folder, false);
}

fn open_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if let Some(config) = app.config().app.windows.first() {
            let _ = WebviewWindowBuilder::from_config(&app, config).and_then(|builder| builder.build());
        }
    });
}

#[tauri::command(async)]
fn get_settings(app: State<App>) -> Settings {
    app.recorder().settings.clone()
}

#[tauri::command(async)]
fn save_settings(handle: AppHandle, app: State<App>, settings: Settings) -> Res<Settings> {
    let mut recorder = app.recorder();
    let previous = recorder.settings.clone();
    recorder.update(settings)?;
    let current = recorder.settings.clone();
    drop(recorder);
    allow_library(&handle, &current.folder);
    if previous.hotkeys != current.hotkeys {
        if let Err(error) = register_hotkeys(&handle, &current.hotkeys) {
            let mut recorder = app.recorder();
            let restored = Settings { hotkeys: previous.hotkeys.clone(), ..current };
            recorder.update(restored)?;
            drop(recorder);
            let _ = register_hotkeys(&handle, &previous.hotkeys);
            return Err(error);
        }
    }
    Ok(current)
}

#[tauri::command(async)]
fn pause_hotkeys(handle: AppHandle, app: State<App>, paused: bool) -> Res<()> {
    if paused {
        return handle.global_shortcut().unregister_all().map_err(|error| error.to_string());
    }
    let hotkeys = app.recorder().settings.hotkeys.clone();
    register_hotkeys(&handle, &hotkeys)
}

#[tauri::command(async)]
fn status(app: State<App>) -> Status {
    app.recorder().status()
}

#[tauri::command(async)]
fn list_monitors() -> Vec<sources::Monitor> {
    sources::monitors()
}

#[tauri::command(async)]
fn list_windows() -> Vec<sources::Window> {
    sources::windows()
}

#[tauri::command(async)]
fn choose_window(app: State<App>, handle: Option<isize>, title: Option<String>) -> Res<()> {
    app.recorder().choose_window(handle.zip(title))
}

#[tauri::command(async)]
fn toggle_recording(app: AppHandle) -> Res<Option<PathBuf>> {
    perform(&app, Action::Record)
}

#[tauri::command(async)]
fn save_clip(app: AppHandle) -> Res<Option<PathBuf>> {
    perform(&app, Action::Clip)
}

#[tauri::command(async)]
fn take_screenshot(app: AppHandle) -> Res<Option<PathBuf>> {
    perform(&app, Action::Screenshot)
}

#[tauri::command(async)]
fn library(app: State<App>) -> Vec<Item> {
    let folder = app.recorder().settings.folder.clone();
    library::list(&folder)
}

fn media(app: &State<App>, path: &Path) -> Res<PathBuf> {
    let folder = app.recorder().settings.folder.clone();
    library::inside(&folder, path)
}

#[tauri::command(async)]
fn rename_item(app: State<App>, path: PathBuf, name: String) -> Res<PathBuf> {
    library::rename(&media(&app, &path)?, &name)
}

#[tauri::command(async)]
fn delete_item(app: State<App>, path: PathBuf) -> Res<()> {
    library::recycle(&media(&app, &path)?)
}

#[tauri::command(async)]
fn load_project(handle: AppHandle, app: State<App>, path: PathBuf) -> Res<Option<String>> {
    let text = library::load_project(&media(&app, &path)?);
    for file in text.iter().flat_map(|text| library::project_files(text)) {
        let _ = handle.asset_protocol_scope().allow_file(file);
    }
    Ok(text)
}

#[tauri::command(async)]
fn save_project(app: State<App>, path: PathBuf, text: String) -> Res<()> {
    library::save_project(&media(&app, &path)?, &text)
}

#[tauri::command(async)]
fn show_in_folder(path: PathBuf) -> Res<()> {
    let argument = if path.is_dir() { path.into_os_string() } else {
        let mut select = std::ffi::OsString::from("/select,");
        select.push(path);
        select
    };
    let explorer = PathBuf::from(std::env::var("SystemRoot").unwrap_or_default()).join("explorer.exe");
    std::process::Command::new(explorer).arg(argument).spawn().map(|_| ()).map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn begin_export(app: State<App>, export: State<Export>, name: String, extension: String, target: Option<PathBuf>) -> Res<()> {
    if extension != "mp4" && extension != "png" {
        return Err("Unknown export format".into());
    }
    let folder = app.recorder().settings.folder.clone();
    let target = match target {
        Some(path) => path.with_extension(&extension),
        None => {
            let name = library::valid_name(&name)?;
            (1..)
                .map(|index| if index == 1 { format!("{name} edit") } else { format!("{name} edit {index}") })
                .map(|name| folder.join(format!("{name}.{extension}")))
                .find(|path| !path.exists())
                .unwrap_or_default()
        }
    };
    export.begin(target)
}

#[tauri::command(async)]
fn write_export(request: tauri::ipc::Request, export: State<Export>) -> Res<()> {
    let position = request
        .headers()
        .get("position")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse().ok())
        .ok_or("Missing position")?;
    match request.body() {
        tauri::ipc::InvokeBody::Raw(data) => export.write(position, data),
        _ => Err("Expected raw data".into()),
    }
}

#[tauri::command(async)]
fn finish_export(app: AppHandle, export: State<Export>) -> Res<PathBuf> {
    let path = export.finish()?;
    let _ = app.emit("library", Some(&path));
    Ok(path)
}

#[tauri::command(async)]
fn cancel_export(export: State<Export>) {
    export.cancel();
}

#[tauri::command(async)]
fn starts_with_windows(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command(async)]
fn set_starts_with_windows(app: AppHandle, enabled: bool) -> Res<()> {
    let manager = app.autolaunch();
    let result = if enabled { manager.enable() } else { manager.disable() };
    result.map_err(|error| error.to_string())
}

#[tauri::command]
async fn check_update(app: AppHandle) -> Res<Option<Offer>> {
    updates::check(&app).await
}

#[tauri::command]
async fn install_update(app: AppHandle) -> Res<()> {
    updates::install(app).await
}

#[tauri::command(async)]
fn take_update_request(updates: State<Updates>) -> bool {
    updates.take_request()
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("open", "Open Backtrack")?,
            &PredefinedMenuItem::separator(app)?,
            &item("clip", "Save clip")?,
            &item("record", "Start or stop recording")?,
            &item("screenshot", "Take screenshot")?,
            &PredefinedMenuItem::separator(app)?,
            &item("update", "Check for updates")?,
            &item("quit", "Quit")?,
        ],
    )?;
    let mut tray = TrayIconBuilder::new().menu(&menu).show_menu_on_left_click(false).tooltip("Backtrack");
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "open" => open_window(app),
        "clip" => perform_in_background(app, Action::Clip),
        "record" => perform_in_background(app, Action::Record),
        "screenshot" => perform_in_background(app, Action::Screenshot),
        "update" => {
            app.state::<Updates>().request();
            open_window(app);
            let _ = app.emit("update-requested", ());
        }
        "quit" => {
            let app = app.clone();
            std::thread::spawn(move || {
                let state = app.state::<App>();
                let _saving = state.saving();
                state.recorder().shut_down();
                app.exit(0);
            });
        }
        _ => {}
    })
    .on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } = event {
            open_window(tray.app_handle());
        }
    })
    .build(app)?;
    Ok(())
}

fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        let mut seconds = 0u32;
        loop {
            std::thread::sleep(Duration::from_secs(1));
            seconds = seconds.wrapping_add(1);
            let state = app.state::<App>();
            let mut recorder = state.recorder();
            if seconds % 3 == 0 {
                recorder.check();
            }
            if app.get_webview_window("main").is_some() {
                let status = recorder.status();
                drop(recorder);
                let _ = app.emit("status", status);
            }
        }
    });
}

pub fn run() {
    let in_background = std::env::args().any(|argument| argument == "--background");
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| open_window(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--background"]),
        ))
        .manage(App { recorder: Mutex::new(Recorder::new(Settings::load().clean())), saving: Mutex::new(()) })
        .manage(Export::default())
        .manage(Updates::default())
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            pause_hotkeys,
            status,
            list_monitors,
            list_windows,
            choose_window,
            toggle_recording,
            save_clip,
            take_screenshot,
            library,
            rename_item,
            delete_item,
            load_project,
            save_project,
            show_in_folder,
            begin_export,
            write_export,
            finish_export,
            cancel_export,
            starts_with_windows,
            set_starts_with_windows,
            check_update,
            install_update,
            take_update_request,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            build_tray(app)?;
            let state = app.state::<App>();
            let mut recorder = state.recorder();
            allow_library(&handle, &recorder.settings.folder);
            let hotkeys = recorder.settings.hotkeys.clone();
            recorder.restart();
            drop(recorder);
            let _ = register_hotkeys(&handle, &hotkeys);
            if !in_background {
                open_window(&handle);
            }
            watch(handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Backtrack could not start");
    app.run(|_, event| {
        if let RunEvent::ExitRequested { api, code: None, .. } = event {
            api.prevent_exit();
        }
    });
}
