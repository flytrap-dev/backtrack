import { open as chooseFolder } from "@tauri-apps/plugin-dialog";
import { useEffect, useState, type ReactNode } from "react";
import type { Notify } from "./App";
import { api, size, type Settings, type Status } from "./api";
import { Dialog, Keys, Segmented, Slider, Toggle } from "./ui";

type Update = (change: Partial<Settings>) => Promise<void>;

function Row({ title, detail, children }: { title: string; detail?: ReactNode; children: ReactNode }) {
  return <div className="setting"><span><b>{title}</b>{detail && <small>{detail}</small>}</span>{children}</div>;
}

const MODIFIERS = ["Control", "Alt", "Shift", "Meta"];

export function KeyField({ label, value, onChange }: { label: string; value: string; onChange: (keys: string) => void }) {
  const [listening, setListening] = useState(false);
  const [hint, setHint] = useState("");
  const listen = (on: boolean) => {
    setListening(on);
    setHint("");
    void api.pauseHotkeys(on).catch(() => undefined);
  };
  const press = (event: React.KeyboardEvent) => {
    if (!listening) return;
    event.preventDefault();
    event.stopPropagation();
    if (MODIFIERS.includes(event.key)) return;
    if (event.key === "Escape") return listen(false);
    const held = [event.ctrlKey && "Control", event.altKey && "Alt", event.shiftKey && "Shift"].filter(Boolean);
    const alone = /^F\d+$/.test(event.code);
    if (held.length === 0 && !alone) return setHint("Add Ctrl, Alt or Shift");
    setListening(false);
    onChange([...held, event.code].join("+"));
  };
  return (
    <button className={`key-field ${listening ? "listening" : ""}`} aria-label={`Shortcut for ${label}`} onClick={() => listen(true)} onKeyDown={press} onBlur={() => listening && listen(false)}>
      {listening ? hint || "Press keys" : <Keys keys={value} />}
    </button>
  );
}

export function SettingsDialog({ settings, status, update, notify, version, checkUpdates, onClose }: { settings: Settings; status: Status | null; update: Update; notify: Notify; version: string; checkUpdates: () => void; onClose: () => void }) {
  const [draft, setDraft] = useState(settings);
  const [autostart, setAutostart] = useState(false);
  useEffect(() => void api.startsWithWindows().then(setAutostart), []);
  useEffect(() => setDraft(settings), [settings]);
  useEffect(() => {
    const changed = draft.megabits !== settings.megabits || draft.system_volume !== settings.system_volume || draft.microphone_volume !== settings.microphone_volume;
    if (!changed) return;
    const timer = window.setTimeout(() => void update({ megabits: draft.megabits, system_volume: draft.system_volume, microphone_volume: draft.microphone_volume }), 450);
    return () => window.clearTimeout(timer);
  }, [draft, settings, update]);
  const pickFolder = async () => {
    const folder = await chooseFolder({ directory: true, defaultPath: settings.folder });
    if (folder) await update({ folder });
  };
  const changeAutostart = async (on: boolean) => {
    try {
      await api.setStartsWithWindows(on);
      setAutostart(on);
    } catch (error) {
      notify(String(error), { bad: true });
    }
  };
  const setKey = (name: keyof Settings["hotkeys"]) => (keys: string) => void update({ hotkeys: { ...settings.hotkeys, [name]: keys } }).then(() => api.pauseHotkeys(false).catch((error) => notify(String(error), { bad: true })));
  const memory = (draft.megabits * 1e6 * (settings.clip_seconds + 3)) / 8;
  return (
    <Dialog title="Settings" wide onClose={onClose}>
      <div className="settings">
        <h3>Shortcuts</h3>
        <Row title="Save clip"><KeyField label="save clip" value={settings.hotkeys.clip} onChange={setKey("clip")} /></Row>
        <Row title="Start or stop recording"><KeyField label="recording" value={settings.hotkeys.record} onChange={setKey("record")} /></Row>
        <Row title="Take screenshot"><KeyField label="screenshot" value={settings.hotkeys.screenshot} onChange={setKey("screenshot")} /></Row>
        <h3>Instant clips</h3>
        <Row title="Keep ready" detail={settings.instant_clips ? "Captures to memory only. Nothing reaches your disk until you save." : "Off. Backtrack uses the graphics card only while recording."}><Toggle label="Instant clips" on={settings.instant_clips} onChange={(on) => void update({ instant_clips: on })} /></Row>
        <Row title="Clip length" detail={`Up to ${size(memory)} of memory`}><Segmented id="length" value={settings.clip_seconds} options={[[15, "15s"], [30, "30s"], [60, "1m"], [120, "2m"]]} onChange={(seconds) => void update({ clip_seconds: seconds })} /></Row>
        <h3>Video</h3>
        <Row title="Resolution" detail="Never scaled above your screen"><Segmented id="height" value={settings.height} options={[[720, "720p"], [1080, "1080p"], [1440, "1440p"], [2160, "4K"]]} onChange={(height) => void update({ height })} /></Row>
        <Row title="Frame rate"><Segmented id="fps" value={settings.fps} options={[[30, "30"], [60, "60"], [120, "120"]]} onChange={(fps) => void update({ fps })} /></Row>
        <Slider label="Quality" unit=" Mbps" min={4} max={80} value={draft.megabits} onChange={(megabits) => setDraft({ ...draft, megabits })} />
        <Row title="Show mouse pointer"><Toggle label="Show mouse pointer" on={settings.cursor} onChange={(cursor) => void update({ cursor })} /></Row>
        <h3>Sound</h3>
        <Row title="Computer audio"><Toggle label="Computer audio" on={settings.system_audio} onChange={(system_audio) => void update({ system_audio })} /></Row>
        {settings.system_audio && <Slider label="Computer volume" unit="%" max={200} value={Math.round(draft.system_volume * 100)} onChange={(value) => setDraft({ ...draft, system_volume: value / 100 })} />}
        <Row title="Microphone"><Toggle label="Microphone" on={settings.microphone} onChange={(microphone) => void update({ microphone })} /></Row>
        {settings.microphone && <Slider label="Microphone volume" unit="%" max={200} value={Math.round(draft.microphone_volume * 100)} onChange={(value) => setDraft({ ...draft, microphone_volume: value / 100 })} />}
        <Row title="Shortcut sounds" detail="A short cue when something is saved"><Toggle label="Shortcut sounds" on={settings.sounds} onChange={(sounds) => void update({ sounds })} /></Row>
        <h3>App</h3>
        <Row title="Library folder" detail={settings.folder}><button className="button" onClick={() => void pickFolder()}>Change</button></Row>
        <Row title="Start with Windows" detail="Opens quietly in the tray"><Toggle label="Start with Windows" on={autostart} onChange={(on) => void changeAutostart(on)} /></Row>
        <Row title="Updates" detail={`Version ${version}`}><button className="button" onClick={checkUpdates}>Check for updates</button></Row>
        {status && status.dropped > 0 && <p className="hint">{status.dropped} frames were skipped since capture started. Lower the quality or frame rate if this keeps growing.</p>}
      </div>
    </Dialog>
  );
}
