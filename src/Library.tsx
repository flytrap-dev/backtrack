import { AnimatePresence, motion } from "motion/react";
import { Camera, FolderOpen, Scissors, Settings2, Trash2 } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { WindowButtons, type Notify } from "./App";
import { api, clock, mediaUrl, size, type Item, type Settings, type Status } from "./api";
import { readyPoster, requestPoster, type Poster } from "./posters";
import { SourcePicker } from "./SourcePicker";
import { Dialog, Keys, Segmented, Toggle } from "./ui";

type Filter = "all" | "clips" | "recordings" | "stills";

const FILTERS: [Filter, string][] = [["all", "All"], ["clips", "Clips"], ["recordings", "Recordings"], ["stills", "Stills"]];

function matches(item: Item, filter: Filter) {
  if (filter === "all") return true;
  if (filter === "stills") return item.still;
  return !item.still && item.name.startsWith("Clip") === (filter === "clips");
}

function Thumbnail({ item }: { item: Item }) {
  const box = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [poster, setPoster] = useState<Poster | null>(() => readyPoster(item));
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "200px" });
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (visible && !poster && !item.still) return requestPoster(item, setPoster);
  }, [visible, poster, item]);
  const picture = item.still ? visible && mediaUrl(item.path) : poster?.url;
  return (
    <span className="thumb" ref={box} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      {picture && <img src={picture} alt="" decoding="async" />}
      {hovered && !item.still && <video src={mediaUrl(item.path)} autoPlay muted loop playsInline />}
      {poster && <em>{clock(poster.length)}</em>}
    </span>
  );
}

interface CardProps {
  item: Item;
  index: number;
  open: (item: Item) => void;
  remove: (item: Item) => void;
}

const Card = memo(function Card({ item, index, open, remove }: CardProps) {
  return (
    <motion.article initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index * 0.025, 0.25) } }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
      <button className="open" onClick={() => open(item)} aria-label={`Edit ${item.name}`}><Thumbnail item={item} /></button>
      <div className="caption">
        <span><b className="clip-text">{item.name}</b><small>{new Date(item.created * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · {size(item.bytes)}</small></span>
        <button className="icon" aria-label={`Show ${item.name} in folder`} title="Show in folder" onClick={() => void api.show(item.path)}><FolderOpen size={14} /></button>
        <button className="icon" aria-label={`Delete ${item.name}`} title="Delete" onClick={() => remove(item)}><Trash2 size={14} /></button>
      </div>
    </motion.article>
  );
});

const Grid = memo(function Grid({ items, open, remove }: { items: Item[]; open: (item: Item) => void; remove: (item: Item) => void }) {
  return (
    <div className="grid">
      <AnimatePresence>
        {items.map((item, index) => <Card key={item.path} item={item} index={index} open={open} remove={remove} />)}
      </AnimatePresence>
    </div>
  );
});

interface Props {
  items: Item[] | null;
  settings: Settings;
  status: Status | null;
  update: (change: Partial<Settings>) => Promise<void>;
  notify: Notify;
  open: (item: Item) => void;
  refresh: () => Promise<Item[]>;
  configure: () => void;
}

export function Library({ items, settings, status, update, notify, open, refresh, configure }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const recording = status?.recording ?? null;
  const shown = useMemo(() => items?.filter((item) => matches(item, filter)) ?? [], [items, filter]);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      notify(String(error), { bad: true });
    }
    setBusy(false);
  };
  const remove = async (item: Item) => {
    setDeleting(null);
    await run(() => api.remove(item.path));
    await refresh();
  };
  return (
    <div className="screen">
      <header className="topbar" data-tauri-drag-region>
        <b className="brand">Backtrack</b>
        <SourcePicker settings={settings} window={status?.window ?? null} update={update} onError={(text) => notify(text, { bad: true })} />
        <span className="spring" />
        <button className="button" disabled={busy} onClick={() => void run(api.screenshot)}><Camera size={15} />Screenshot</button>
        <button className={`button record ${recording !== null ? "live" : ""}`} disabled={busy} onClick={() => void run(api.record)}>
          <i />{recording !== null ? <span className="mono">{clock(recording)}</span> : "Record"}
        </button>
        <button className="icon" aria-label="Settings" title="Settings" onClick={configure}><Settings2 size={17} /></button>
        <WindowButtons />
      </header>
      <main className="library">
        <section className={`rewind ${settings.instant_clips ? "on" : ""}`}>
          <Toggle label="Instant clips" on={settings.instant_clips} onChange={(on) => void update({ instant_clips: on })} />
          <div>
            <b>Instant clips</b>
            <p>{settings.instant_clips
              ? <>The last {settings.clip_seconds} seconds stay in memory. Press <Keys keys={settings.hotkeys.clip} /> to save them.</>
              : "Turn on to save the last moments of your screen with one shortcut."}</p>
          </div>
          {settings.instant_clips && status && (
            <>
              <span className="tape" title={`${size(status.buffer_bytes)} of memory`}><i style={{ transform: `scaleX(${Math.min(1, status.buffered / settings.clip_seconds)})` }} /></span>
              <span className="mono buffered">{Math.floor(status.buffered)}s · {size(status.buffer_bytes)}</span>
              <button className="button accent" disabled={busy || status.buffered < 1} onClick={() => void run(api.clip)}><Scissors size={14} />Save clip</button>
            </>
          )}
        </section>
        {status?.problem && <p className="problem">{status.problem}</p>}
        <div className="library-bar">
          <Segmented id="filter" value={filter} options={FILTERS} onChange={setFilter} />
          <button className="button ghost" onClick={() => void api.show(settings.folder)}><FolderOpen size={14} />Open folder</button>
        </div>
        {items && shown.length === 0 && (
          <div className="empty">
            <b>{filter === "all" ? "Nothing recorded yet" : "Nothing here yet"}</b>
            <p>Press <Keys keys={settings.hotkeys.record} /> to record, or <Keys keys={settings.hotkeys.screenshot} /> to take a still.</p>
          </div>
        )}
        <Grid items={shown} open={open} remove={setDeleting} />
      </main>
      <AnimatePresence>
        {deleting && (
          <Dialog title="Move to Recycle Bin?" onClose={() => setDeleting(null)}>
            <p>{deleting.name} leaves your library. You can restore it from the Recycle Bin, but its edits are lost.</p>
            <footer><button className="button" onClick={() => setDeleting(null)}>Cancel</button><button className="button danger" onClick={() => void remove(deleting)}>Move to Recycle Bin</button></footer>
          </Dialog>
        )}
      </AnimatePresence>
    </div>
  );
}
