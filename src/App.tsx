import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { Menu } from "@tauri-apps/api/menu";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AnimatePresence, MotionConfig } from "motion/react";
import { Minus, Square, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api, type Item, type Settings, type Status } from "./api";
import { Library } from "./Library";
import { SettingsDialog } from "./SettingsDialog";
import { Notices, type Notice } from "./ui";
import { UpdateDialog } from "./UpdateDialog";
import { Welcome } from "./Welcome";

const Editor = lazy(() => import("./editor/Editor").then((module) => ({ default: module.Editor })));

export type Notify = (text: string, options?: { bad?: boolean; action?: Notice["action"] }) => void;

export function WindowButtons() {
  const appWindow = getCurrentWindow();
  return (
    <div className="window-buttons">
      <button aria-label="Minimize" onClick={() => void appWindow.minimize()}><Minus size={14} /></button>
      <button aria-label="Maximize" onClick={() => void appWindow.toggleMaximize()}><Square size={11} /></button>
      <button aria-label="Close to tray" title="Close to tray" className="close" onClick={() => void appWindow.close()}><X size={15} /></button>
    </div>
  );
}

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [open, setOpen] = useState<Item | null>(null);
  const [configuring, setConfiguring] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [version, setVersion] = useState("");
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setNotices((current) => current.filter((notice) => notice.id !== id)), []);
  const notify = useCallback<Notify>((text, options) => {
    const id = nextId.current++;
    setNotices((current) => [...current.slice(-2), { id, text, ...options }]);
    window.setTimeout(() => dismiss(id), options?.bad ? 7000 : 4500);
  }, [dismiss]);

  const refresh = useCallback(async () => {
    const found = await api.library();
    setItems(found);
    return found;
  }, []);

  useEffect(() => {
    api.settings().then(setSettings, (error) => notify(String(error), { bad: true }));
    api.status().then(setStatus, () => setStatus(null));
    void refresh();
    const stops = [
      listen<Status>("status", ({ payload }) => setStatus(payload)),
      listen<string>("problem", ({ payload }) => notify(payload, { bad: true })),
      listen<string | null>("library", async ({ payload }) => {
        const saved = (await refresh()).find((item) => item.path === payload);
        if (saved) notify(`Saved ${saved.name}`, { action: { label: "Open", run: () => setOpen(saved) } });
      }),
    ];
    return () => stops.forEach((stop) => void stop.then((run) => run()));
  }, [notify, refresh]);

  const checkUpdates = useCallback(() => {
    setConfiguring(false);
    setUpdating(true);
  }, []);

  useEffect(() => {
    void getVersion().then(setVersion);
    const answerTray = async () => {
      if (await api.takeUpdateRequest()) checkUpdates();
    };
    void answerTray();
    const stop = listen("update-requested", () => void answerTray());
    return () => void stop.then((run) => run());
  }, [checkUpdates]);

  useEffect(() => {
    const showMenu = async (event: MouseEvent) => {
      if (event.defaultPrevented || (event.target instanceof Element && event.target.closest("input, textarea"))) return;
      event.preventDefault();
      const menu = await Menu.new({
        items: [
          { id: "settings", text: "Settings", action: () => setConfiguring(true) },
          { id: "updates", text: "Check for updates", action: checkUpdates },
        ],
      });
      await menu.popup();
    };
    window.addEventListener("contextmenu", showMenu);
    return () => window.removeEventListener("contextmenu", showMenu);
  }, [checkUpdates]);

  const update = useCallback(async (change: Partial<Settings>) => {
    if (!settings) return;
    try {
      setSettings(await api.saveSettings({ ...settings, ...change }));
      setStatus(await api.status());
      if (change.folder) void refresh();
    } catch (error) {
      notify(String(error), { bad: true });
      setSettings(await api.settings());
    }
  }, [settings, notify, refresh]);

  if (!settings) return null;
  return (
    <MotionConfig reducedMotion="never">
      {open ? (
        <Suspense fallback={null}>
          <Editor key={open.path} item={open} notify={notify} onClose={() => { setOpen(null); void refresh(); }} onRenamed={(path, name) => setOpen({ ...open, path, name })} />
        </Suspense>
      ) : (
        <Library items={items} settings={settings} status={status} update={update} notify={notify} open={setOpen} refresh={refresh} configure={() => setConfiguring(true)} />
      )}
      <AnimatePresence>
        {configuring && <SettingsDialog key="settings" settings={settings} status={status} update={update} notify={notify} version={version} checkUpdates={checkUpdates} onClose={() => setConfiguring(false)} />}
        {updating && <UpdateDialog key="update" version={version} onClose={() => setUpdating(false)} />}
        {!settings.welcomed && <Welcome key="welcome" settings={settings} update={update} />}
      </AnimatePresence>
      <Notices notices={notices} dismiss={dismiss} />
    </MotionConfig>
  );
}
