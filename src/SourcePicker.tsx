import { AppWindow, Check, ChevronDown, Monitor as MonitorIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type Monitor, type Settings } from "./api";

interface Props {
  settings: Settings;
  window: string | null;
  update: (change: Partial<Settings>) => Promise<void>;
  onError: (text: string) => void;
}

export function SourcePicker({ settings, window: chosenWindow, update, onError }: Props) {
  const [open, setOpen] = useState(false);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [windows, setWindows] = useState<{ handle: number; title: string }[]>([]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => void api.monitors().then(setMonitors), []);
  useEffect(() => {
    if (!open) return;
    void api.windows().then(setWindows);
    const outside = (event: MouseEvent) => !box.current?.contains(event.target as Node) && setOpen(false);
    window.addEventListener("mousedown", outside);
    return () => window.removeEventListener("mousedown", outside);
  }, [open]);
  const monitor = monitors.find((item) => item.id === settings.monitor) ?? monitors[0];
  const pick = async (run: () => Promise<void>) => {
    setOpen(false);
    try {
      await run();
    } catch (error) {
      onError(String(error));
    }
  };
  const pickMonitor = (id: string) => pick(async () => {
    await api.chooseWindow(null, null);
    await update({ monitor: id });
  });
  return (
    <div className="picker" ref={box}>
      <button className="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {chosenWindow ? <AppWindow size={15} /> : <MonitorIcon size={15} />}
        <span className="clip-text">{chosenWindow ?? monitor?.name ?? "Display"}</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="menu">
          <small>Displays</small>
          {monitors.map((item) => (
            <button key={item.id} onClick={() => void pickMonitor(item.id)}>
              <MonitorIcon size={14} /><span className="clip-text">{item.name}</span><em>{item.width} × {item.height}</em>
              {!chosenWindow && monitor?.id === item.id && <Check size={14} />}
            </button>
          ))}
          <small>Windows</small>
          {windows.map((item) => (
            <button key={item.handle} onClick={() => void pick(() => api.chooseWindow(item.handle, item.title))}>
              <AppWindow size={14} /><span className="clip-text">{item.title}</span>
              {chosenWindow === item.title && <Check size={14} />}
            </button>
          ))}
          {windows.length === 0 && <p>No open windows</p>}
        </div>
      )}
    </div>
  );
}
