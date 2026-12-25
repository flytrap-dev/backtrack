use crate::capture::Res;
use crate::settings::data_folder;
use serde::Serialize;
use std::fs::{self, File};
use std::os::windows::fs::FileExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use windows::core::PCWSTR;
use windows::Win32::UI::Shell::*;

#[derive(Serialize)]
pub struct Item {
    path: PathBuf,
    name: String,
    still: bool,
    bytes: u64,
    created: u64,
}

fn is_media(path: &Path) -> Option<bool> {
    let extension = path.extension()?.to_string_lossy().to_lowercase();
    match extension.as_str() {
        "mp4" => Some(false),
        "png" => Some(true),
        _ => None,
    }
}

pub fn list(folder: &Path) -> Vec<Item> {
    let mut items: Vec<Item> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let still = is_media(&path)?;
            let metadata = entry.metadata().ok().filter(|metadata| metadata.is_file())?;
            let time = metadata.created().or_else(|_| metadata.modified()).ok()?;
            Some(Item {
                name: path.file_stem()?.to_string_lossy().into(),
                still,
                bytes: metadata.len(),
                created: time.duration_since(UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_secs()),
                path,
            })
        })
        .collect();
    items.sort_by_key(|item| std::cmp::Reverse(item.created));
    items
}

pub fn inside(folder: &Path, path: &Path) -> Res<PathBuf> {
    let outside = "That file is not in your library";
    let folder = folder.canonicalize().map_err(|_| outside)?;
    let real = path.canonicalize().map_err(|_| "That file no longer exists")?;
    if real.parent() == Some(folder.as_path()) && is_media(&real).is_some() {
        return Ok(path.to_path_buf());
    }
    Err(outside.into())
}

fn project_file(media: &Path) -> PathBuf {
    let name = media.file_name().unwrap_or_default().to_string_lossy();
    data_folder().join("projects").join(format!("{name}.json"))
}

pub fn load_project(media: &Path) -> Option<String> {
    fs::read_to_string(project_file(media)).ok()
}

const EXTRAS: [&str; 14] = ["mp4", "webm", "mov", "m4v", "mp3", "wav", "m4a", "aac", "ogg", "flac", "png", "jpg", "jpeg", "webp"];

pub fn project_files(text: &str) -> Vec<PathBuf> {
    let project: serde_json::Value = serde_json::from_str(text).unwrap_or_default();
    let used = ["segments", "pictures", "sounds"].iter().filter_map(|list| project[list].as_array()).flatten().map(|item| &item["path"]);
    used.chain([&project["background"]["value"]])
        .filter_map(|value| value.as_str())
        .map(PathBuf::from)
        .filter(|path| {
            let known = path.extension().is_some_and(|kind| EXTRAS.contains(&kind.to_string_lossy().to_lowercase().as_str()));
            path.is_absolute() && known && path.is_file()
        })
        .collect()
}

pub fn save_project(media: &Path, text: &str) -> Res<()> {
    let file = project_file(media);
    fs::create_dir_all(file.parent().unwrap_or(&file))
        .and_then(|_| fs::write(&file, text))
        .map_err(|error| format!("Could not save your edits: {error}"))
}

pub fn valid_name(name: &str) -> Res<&str> {
    let name = name.trim().trim_end_matches('.');
    let forbidden = |letter: char| letter.is_control() || r#"<>:"/\|?*"#.contains(letter);
    if name.is_empty() || name.len() > 180 || name.chars().any(forbidden) {
        return Err(r#"Names cannot be empty or contain < > : " / \ | ? *"#.into());
    }
    Ok(name)
}

pub fn rename(media: &Path, name: &str) -> Res<PathBuf> {
    let extension = media.extension().unwrap_or_default().to_string_lossy().to_string();
    let target = media.with_file_name(format!("{}.{extension}", valid_name(name)?));
    if target == media {
        return Ok(target);
    }
    if target.exists() {
        return Err("A file with that name already exists".into());
    }
    fs::rename(media, &target).map_err(|error| format!("Could not rename: {error}"))?;
    let _ = fs::rename(project_file(media), project_file(&target));
    Ok(target)
}

pub fn recycle(media: &Path) -> Res<()> {
    let mut from: Vec<u16> = media.to_string_lossy().encode_utf16().collect();
    from.extend([0, 0]);
    let mut operation = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(from.as_ptr()),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI).0 as u16,
        ..Default::default()
    };
    let status = unsafe { SHFileOperationW(&mut operation) };
    if status != 0 || media.exists() {
        return Err("Windows could not move the file to the Recycle Bin. It may be in use.".into());
    }
    let _ = fs::remove_file(project_file(media));
    Ok(())
}

pub fn fresh_path(folder: &Path, label: &str, extension: &str) -> Res<PathBuf> {
    fs::create_dir_all(folder).map_err(|error| format!("Could not open the library folder: {error}"))?;
    let time = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
    let base = format!(
        "{label} {:04}-{:02}-{:02} {:02}.{:02}.{:02}",
        time.wYear, time.wMonth, time.wDay, time.wHour, time.wMinute, time.wSecond
    );
    Ok((1..)
        .map(|index| if index == 1 { base.clone() } else { format!("{base} ({index})") })
        .map(|name| folder.join(format!("{name}.{extension}")))
        .find(|path| !path.exists())
        .unwrap_or_default())
}

#[derive(Default)]
pub struct Export(Mutex<Option<(File, PathBuf, PathBuf)>>);

impl Export {
    pub fn begin(&self, target: PathBuf) -> Res<()> {
        self.cancel();
        let partial = target.with_extension("backtrack-part");
        let file = File::create(&partial).map_err(|error| format!("Could not create the export: {error}"))?;
        *self.0.lock().map_err(|_| "Export stopped")? = Some((file, partial, target));
        Ok(())
    }

    pub fn write(&self, mut position: u64, mut data: &[u8]) -> Res<()> {
        let slot = self.0.lock().map_err(|_| "Export stopped")?;
        let (file, ..) = slot.as_ref().ok_or("The export was cancelled")?;
        while !data.is_empty() {
            let written = file.seek_write(data, position).map_err(|error| format!("Could not write the export: {error}"))?;
            position += written as u64;
            data = &data[written..];
        }
        Ok(())
    }

    pub fn finish(&self) -> Res<PathBuf> {
        let (file, partial, target) = self.0.lock().map_err(|_| "Export stopped")?.take().ok_or("The export was cancelled")?;
        drop(file);
        fs::rename(&partial, &target).map_err(|error| format!("Could not finish the export: {error}"))?;
        Ok(target)
    }

    pub fn is_active(&self) -> bool {
        self.0.lock().is_ok_and(|slot| slot.is_some())
    }

    pub fn cancel(&self) {
        if let Some((file, partial, _)) = self.0.lock().ok().and_then(|mut slot| slot.take()) {
            drop(file);
            let _ = fs::remove_file(partial);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_only_existing_media_in_projects() {
        let base = std::env::temp_dir().join(format!("backtrack-files-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let [song, notes] = [base.join("song.mp3"), base.join("notes.txt")];
        fs::write(&song, "x").unwrap();
        fs::write(&notes, "x").unwrap();
        let text = serde_json::json!({
            "segments": [{ "path": "" }, { "path": base.join("gone.mp4") }],
            "sounds": [{ "path": song }, { "path": "effect:pop" }, { "path": notes }],
        });
        assert_eq!(project_files(&text.to_string()), vec![song]);
        assert!(project_files("not json").is_empty());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn only_touches_media_inside_the_library() {
        let base = std::env::temp_dir().join(format!("backtrack-{}", std::process::id()));
        let library = base.join("library");
        fs::create_dir_all(&library).unwrap();
        for file in [base.join("out.mp4"), library.join("in.mp4"), library.join("notes.txt")] {
            fs::write(file, "x").unwrap();
        }
        assert!(inside(&library, &library.join("in.mp4")).is_ok());
        assert!(inside(&library, &library.join("notes.txt")).is_err());
        assert!(inside(&library, &library.join(r"..\out.mp4")).is_err());
        assert!(rename(&library.join("in.mp4"), r"..\escape").is_err());
        assert_eq!(rename(&library.join("in.mp4"), "new").unwrap(), library.join("new.mp4"));
        let export = Export::default();
        export.begin(library.join("done.mp4")).unwrap();
        export.write(3, b"def").unwrap();
        export.write(0, b"abc").unwrap();
        assert_eq!(fs::read(export.finish().unwrap()).unwrap(), b"abcdef");
        assert!(export.write(0, b"x").is_err());
        fs::remove_dir_all(base).unwrap();
    }
}
