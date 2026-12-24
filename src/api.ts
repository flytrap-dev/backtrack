import { convertFileSrc, invoke } from "@tauri-apps/api/core";

export interface Settings {
  folder: string;
  monitor: string;
  height: number;
  fps: number;
  megabits: number;
  cursor: boolean;
  system_audio: boolean;
  microphone: boolean;
  system_volume: number;
  microphone_volume: number;
  instant_clips: boolean;
  clip_seconds: number;
  sounds: boolean;
  hotkeys: { clip: string; record: string; screenshot: string };
  welcomed: boolean;
}

export interface Status {
  recording: number | null;
  buffered: number;
  buffer_bytes: number;
  dropped: number;
  active: boolean;
  window: string | null;
  problem: string | null;
}

export interface Item {
  path: string;
  name: string;
  still: boolean;
  bytes: number;
  created: number;
}

export interface Monitor {
  id: string;
  name: string;
  width: number;
  height: number;
  primary: boolean;
}

export interface Offer {
  version: string;
  notes: string;
}

export const api = {
  settings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  pauseHotkeys: (paused: boolean) => invoke<void>("pause_hotkeys", { paused }),
  status: () => invoke<Status>("status"),
  monitors: () => invoke<Monitor[]>("list_monitors"),
  windows: () => invoke<{ handle: number; title: string }[]>("list_windows"),
  chooseWindow: (handle: number | null, title: string | null) => invoke<void>("choose_window", { handle, title }),
  record: () => invoke<string | null>("toggle_recording"),
  clip: () => invoke<string | null>("save_clip"),
  screenshot: () => invoke<string | null>("take_screenshot"),
  library: () => invoke<Item[]>("library"),
  rename: (path: string, name: string) => invoke<string>("rename_item", { path, name }),
  remove: (path: string) => invoke<void>("delete_item", { path }),
  loadProject: (path: string) => invoke<string | null>("load_project", { path }),
  saveProject: (path: string, text: string) => invoke<void>("save_project", { path, text }),
  show: (path: string) => invoke<void>("show_in_folder", { path }),
  beginExport: (name: string, extension: string, target: string | null) => invoke<void>("begin_export", { name, extension, target }),
  writeExport: (data: Uint8Array, position: number) => invoke<void>("write_export", data, { headers: { position: String(position) } }),
  finishExport: () => invoke<string>("finish_export"),
  cancelExport: () => invoke<void>("cancel_export"),
  startsWithWindows: () => invoke<boolean>("starts_with_windows"),
  setStartsWithWindows: (enabled: boolean) => invoke<void>("set_starts_with_windows", { enabled }),
  checkUpdate: () => invoke<Offer | null>("check_update"),
  installUpdate: () => invoke<void>("install_update"),
  takeUpdateRequest: () => invoke<boolean>("take_update_request"),
};

export const mediaUrl = (path: string) => convertFileSrc(path);

export function size(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(bytes < 1e8 ? 1 : 0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function clock(seconds: number, tenths = false): string {
  const total = Math.max(0, seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const end = tenths ? (Math.floor(rest * 10) / 10).toFixed(1).padStart(4, "0") : String(Math.floor(rest)).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${end}` : `${minutes}:${end}`;
}

export const keyLabel = (keys: string) => keys.replace(/Key|Digit|Arrow/g, "").replace("Control", "Ctrl").split("+");
