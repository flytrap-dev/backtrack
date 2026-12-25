import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { keyLabel } from "./api";

export const spring = { type: "spring", stiffness: 520, damping: 40 } as const;

export function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} className={`toggle ${on ? "on" : ""}`} onClick={() => onChange(!on)}>
      <motion.span initial={false} animate={{ x: on ? 16 : 0 }} transition={spring} />
    </button>
  );
}

export function Segmented<T extends string | number>({ id, value, options, onChange }: { id: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map(([key, label]) => (
        <button key={key} role="radio" aria-checked={value === key} onClick={() => onChange(key)}>
          {value === key && <motion.i layoutId={id} transition={spring} />}
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

export function Slider({ label, value, min = 0, max = 100, step = 1, unit = "", onChange }: { label: string; value: number; min?: number; max?: number; step?: number; unit?: string; onChange: (value: number) => void }) {
  const at = (amount: number) => ((amount - min) / Math.max(0.0001, max - min)) * 100;
  const [low, high] = [at(Math.min(Math.max(min, 0), value)), at(Math.max(Math.max(min, 0), value))];
  return (
    <label className="slider">
      <i className={min < 0 && value < 0 ? "below" : ""} style={{ left: `${low}%`, width: `${high - low}%` }} />
      <span>{label}</span>
      <em>{Number(value.toFixed(2))}{unit}</em>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}

export function Keys({ keys }: { keys: string }) {
  return <span className="keys">{keys ? keyLabel(keys).map((key) => <kbd key={key}>{key}</kbd>) : <em>None</em>}</span>;
}

export function Dialog({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, []);
  return (
    <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <motion.div ref={box} tabIndex={-1} role="dialog" aria-modal aria-label={title} className={`dialog ${wide ? "wide" : ""}`} initial={{ y: 14, scale: 0.98 }} animate={{ y: 0, scale: 1 }} exit={{ y: 8, scale: 0.985 }} transition={spring}>
        <header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
        {children}
      </motion.div>
    </motion.div>
  );
}

export interface Notice {
  id: number;
  text: string;
  bad?: boolean;
  action?: { label: string; run: () => void };
}

export function Notices({ notices, dismiss }: { notices: Notice[]; dismiss: (id: number) => void }) {
  return (
    <div className="notices" role="status">
      <AnimatePresence>
        {notices.map((notice) => (
          <motion.div key={notice.id} layout className={notice.bad ? "bad" : ""} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={spring}>
            <span>{notice.text}</span>
            {notice.action && <button className="link" onClick={() => { notice.action?.run(); dismiss(notice.id); }}>{notice.action.label}</button>}
            <button className="icon" aria-label="Dismiss" onClick={() => dismiss(notice.id)}><X size={13} /></button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
