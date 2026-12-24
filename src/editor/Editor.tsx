import { convertFileSrc } from "@tauri-apps/api/core";
import { save as chooseTarget } from "@tauri-apps/plugin-dialog";
import { AnimatePresence } from "motion/react";
import { ChevronDown, Copy, Crop, Folder, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { WindowButtons, type Notify } from "../App";
import { api, mediaUrl, type Item } from "../api";
import { Dialog, Segmented } from "../ui";
import { Composer } from "./compose";
import { CropBox } from "./CropBox";
import { exportVideo, renderStill, saveStill } from "./exporting";
import { Inspector, type Tab } from "./Inspector";
import { createProject, locate, newId, outputSize, projectLength, restoreProject, split, type Project } from "./project";
import { Timeline, type Change, type Selection } from "./Timeline";

interface Media { element: HTMLVideoElement | HTMLImageElement; width: number; height: number; length: number }
interface History { past: Project[]; present: Project; future: Project[] }

const FULL = { x: 0, y: 0, width: 1, height: 1 };
const MERGE_WINDOW = 700;

async function openMedia(item: Item): Promise<Media> {
  const url = mediaUrl(item.path);
  if (item.still) {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    await image.decode();
    return { element: image, width: image.naturalWidth, height: image.naturalHeight, length: 1 };
  }
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.preload = "auto";
  video.preservesPitch = false;
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("This video could not be opened"));
  });
  return { element: video, width: video.videoWidth, height: video.videoHeight, length: video.duration };
}

interface Props { item: Item; notify: Notify; onClose: () => void; onRenamed: (path: string, name: string) => void }

export function Editor({ item, notify, onClose, onRenamed }: Props) {
  const [media, setMedia] = useState<Media | null>(null);
  const [history, setHistory] = useState<History>({ past: [], present: createProject(1), future: [] });
  const [selection, setSelection] = useState<Selection>(null);
  const [tab, setTab] = useState<Tab>("background");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [still, setStill] = useState(item.still);
  const [cropping, setCropping] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [name, setName] = useState(item.name);
  const composer = useMemo(() => new Composer(), []);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const lastEdit = useRef({ key: "", at: 0 });
  const live = useRef({ time: 0, playing: false, index: 0 });
  const project = history.present;
  const projectRef = useRef(project);
  projectRef.current = project;
  const length = projectLength(project);
  const video = media?.element instanceof HTMLVideoElement ? media.element : null;

  const change = useCallback<Change>((edit, key = "") => {
    const now = performance.now();
    const merge = key !== "" && key === lastEdit.current.key && now - lastEdit.current.at < MERGE_WINDOW;
    lastEdit.current = { key, at: now };
    setHistory((current) => {
      const next = edit(current.present);
      if (next === current.present) return current;
      return { past: merge ? current.past : [...current.past.slice(-99), current.present], present: next, future: [] };
    });
  }, []);
  const undo = useCallback(() => {
    lastEdit.current.key = "";
    setHistory((current) => (current.past.length === 0 ? current : { past: current.past.slice(0, -1), present: current.past.at(-1)!, future: [current.present, ...current.future] }));
  }, []);
  const redo = useCallback(() => {
    lastEdit.current.key = "";
    setHistory((current) => (current.future.length === 0 ? current : { past: [...current.past, current.present], present: current.future[0], future: current.future.slice(1) }));
  }, []);

  const loadImage = useCallback(async (path: string, announce = true) => {
    try {
      const blob = await fetch(convertFileSrc(path)).then((response) => { if (!response.ok) throw new Error(); return response.blob(); });
      composer.image = await createImageBitmap(blob);
      if (announce) change((current) => ({ ...current, background: { kind: "image", value: path }, padding: current.padding || 30 }));
    } catch {
      notify("That background image could not be opened", { bad: true });
    }
  }, [change, composer, notify]);

  const paint = useCallback(() => {
    const surface = canvas.current?.getContext("2d", { alpha: false });
    if (!surface || !media) return;
    const current = projectRef.current;
    const drawFrom = cropping ? { ...createProject(1), crop: FULL, shadow: 0 } : current;
    composer.draw(surface, drawFrom, cropping ? -1 : live.current.time, media.width, media.height, (context, from, to) => context.drawImage(media.element, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height));
  }, [composer, cropping, media]);

  const seek = useCallback((target: number) => {
    const limit = projectLength(projectRef.current);
    const next = Math.min(Math.max(0, target), limit);
    live.current.time = next;
    setTime(next);
    if (!video) return paint();
    const place = locate(projectRef.current, next);
    live.current.index = place.index;
    video.playbackRate = place.segment.speed;
    video.currentTime = Math.min(place.source, Math.max(0, video.duration - 0.01));
  }, [paint, video]);

  const pause = useCallback(() => {
    live.current.playing = false;
    setPlaying(false);
    video?.pause();
  }, [video]);
  const togglePlay = useCallback(() => {
    if (!video) return;
    if (live.current.playing) return pause();
    if (live.current.time >= projectLength(projectRef.current) - 0.05) seek(0);
    live.current.playing = true;
    setPlaying(true);
    void video.play().catch(pause);
  }, [pause, seek, video]);

  useEffect(() => {
    let active = true;
    let opened: Media | null = null;
    Promise.all([openMedia(item), api.loadProject(item.path)]).then(async ([found, saved]) => {
      opened = found;
      if (!active) return;
      const restored = restoreProject(saved, found.length);
      if (restored.background.kind === "image") await loadImage(restored.background.value, false);
      await document.fonts.load('600 40px "Geist Variable"');
      setHistory({ past: [], present: restored, future: [] });
      setMedia(found);
    }, (error) => { notify(String(error), { bad: true }); onClose(); });
    return () => {
      active = false;
      if (opened?.element instanceof HTMLVideoElement) {
        opened.element.pause();
        opened.element.removeAttribute("src");
        opened.element.load();
      }
    };
  }, []);

  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setStage({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const view = useMemo(() => {
    if (!media || stage.width === 0) return { width: 0, height: 0 };
    const [width, height] = outputSize(cropping ? createProject(1) : project, media.width, media.height, 1000);
    const scale = Math.min(stage.width / width, stage.height / height);
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
  }, [cropping, media, project.aspect, project.crop, stage]);

  useEffect(() => {
    if (!canvas.current || view.width === 0) return;
    const density = Math.min(window.devicePixelRatio, 1600 / view.width);
    const [width, height] = [Math.round(view.width * density), Math.round(view.height * density)];
    if (canvas.current.width !== width || canvas.current.height !== height) {
      canvas.current.width = width;
      canvas.current.height = height;
    }
    paint();
  }, [paint, project, view]);

  useEffect(() => {
    if (!video) return;
    video.volume = Math.min(1, project.volume / 100);
    video.addEventListener("seeked", paint);
    return () => video.removeEventListener("seeked", paint);
  }, [paint, project.volume, video]);

  useEffect(() => {
    if (live.current.time > length) seek(length);
    else if (!live.current.playing) seek(live.current.time);
  }, [project.segments]);

  useEffect(() => {
    if (!playing || !video) return;
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const current = projectRef.current;
      const segment = current.segments[live.current.index];
      if (!segment || video.seeking) return;
      const offset = current.segments.slice(0, live.current.index).reduce((sum, other) => sum + (other.end - other.start) / other.speed, 0);
      if (video.currentTime >= segment.end - 0.012 || video.ended) {
        const next = current.segments[live.current.index + 1];
        if (!next) {
          seek(projectLength(current));
          return pause();
        }
        live.current.index += 1;
        video.playbackRate = next.speed;
        if (Math.abs(video.currentTime - next.start) > 0.04) video.currentTime = next.start;
        return;
      }
      live.current.time = offset + Math.max(0, video.currentTime - segment.start) / segment.speed;
      setTime(live.current.time);
      paint();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [paint, pause, playing, seek, video]);

  useEffect(() => {
    if (!media || history.past.length + history.future.length === 0) return;
    const timer = window.setTimeout(() => void api.saveProject(item.path, JSON.stringify(project)).catch((error) => notify(String(error), { bad: true })), 500);
    return () => window.clearTimeout(timer);
  }, [history, item.path, media, notify, project]);

  const addAt = useCallback((duration: number) => {
    const total = projectLength(projectRef.current);
    const start = Math.min(live.current.time, Math.max(0, total - duration));
    return { id: newId(), start, end: Math.min(total, start + duration) };
  }, []);
  const choose = useCallback((next: Selection) => {
    setSelection(next);
    if (next) setTab("selected");
  }, []);
  const addText = useCallback(() => {
    const place = addAt(3);
    change((current) => ({ ...current, texts: [...current.texts, { ...place, text: "Your text", x: 0.5, y: 0.82, size: 6, color: "#ffffff", backdrop: true }] }));
    choose({ kind: "text", id: place.id });
    if (live.current.time < place.start + 0.2) seek(Math.min(place.end, place.start + 0.2));
  }, [addAt, change, choose, seek]);
  const addZoom = useCallback(() => {
    const now = live.current.time;
    if (projectRef.current.zooms.some((zoom) => now >= zoom.start && now < zoom.end)) return notify("There is already a zoom here. Move the playhead first.", { bad: true });
    const total = projectLength(projectRef.current);
    const limit = Math.min(total, ...projectRef.current.zooms.filter((zoom) => zoom.start >= now).map((zoom) => zoom.start));
    if (limit - now < 0.4) return notify("There is not enough room for a zoom here", { bad: true });
    const place = { id: newId(), start: now, end: Math.min(limit, now + 2.5) };
    change((current) => ({ ...current, zooms: [...current.zooms, { ...place, scale: 1.8, x: 0.5, y: 0.5 }].sort((a, b) => a.start - b.start) }));
    choose({ kind: "zoom", id: place.id });
  }, [change, choose, notify]);
  const splitHere = useCallback(() => change((current) => split(current, live.current.time)), [change]);
  const removeSelected = useCallback(() => {
    if (!selection) return;
    change((current) => ({
      ...current,
      texts: current.texts.filter((entry) => entry.id !== selection.id),
      zooms: current.zooms.filter((entry) => entry.id !== selection.id),
      segments: current.segments.length > 1 ? current.segments.filter((entry) => entry.id !== selection.id) : current.segments,
    }));
    setSelection(null);
  }, [change, selection]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = target.matches("textarea, input:not([type=range]):not([type=color])");
      if (typing || exporting || deleting) return;
      const key = event.key.toLowerCase();
      if (event.ctrlKey && key === "z") return event.shiftKey ? redo() : undo();
      if (event.ctrlKey && key === "y") return redo();
      if (event.ctrlKey || event.altKey || still) return;
      const actions: Record<string, () => void> = { " ": togglePlay, s: splitHere, t: addText, z: addZoom, delete: removeSelected, backspace: removeSelected, arrowleft: () => seek(live.current.time - 1 / 30), arrowright: () => seek(live.current.time + 1 / 30), home: () => seek(0), end: () => seek(length) };
      const action = actions[key];
      if (!action || (target.matches("input[type=range]") && key.startsWith("arrow"))) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addText, addZoom, deleting, exporting, length, redo, removeSelected, seek, splitHere, still, togglePlay, undo]);

  const placeSelected = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!selection || selection.kind === "segment" || cropping || event.buttons !== 1) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    const y = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height));
    const list = selection.kind === "text" ? "texts" : "zooms";
    change((current) => ({ ...current, [list]: (current[list] as { id: string }[]).map((entry) => (entry.id === selection.id ? { ...entry, x, y } : entry)) }), `place-${selection.id}`);
  };
  const commitName = async () => {
    if (name.trim() === item.name) return;
    try {
      const path = await api.rename(item.path, name);
      onRenamed(path, name.trim());
    } catch (error) {
      notify(String(error), { bad: true });
      setName(item.name);
    }
  };
  const close = async () => {
    pause();
    if (history.past.length > 0) await api.saveProject(item.path, JSON.stringify(project)).catch(() => undefined);
    onClose();
  };
  const remove = async () => {
    setDeleting(false);
    if (video) {
      video.removeAttribute("src");
      video.load();
    }
    try {
      await api.remove(item.path);
      onClose();
    } catch (error) {
      notify(String(error), { bad: true });
    }
  };
  const mode = (next: "still" | "motion") => {
    pause();
    setStill(next === "still");
    if (next === "still" && tab === "sound") setTab("background");
  };

  return (
    <div className="screen editor">
      <header className="topbar" data-tauri-drag-region>
        <button className="crumb" onClick={() => void close()}><Folder size={15} />Library</button>
        <span className="slash">/</span>
        <input className="name" aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} onBlur={() => void commitName()} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
        <button className="icon danger-text" aria-label="Delete" title="Delete" onClick={() => setDeleting(true)}><Trash2 size={16} /></button>
        <span className="spring" />
        {!item.still && <Segmented id="mode" value={still ? "still" : "motion"} options={[["still", "Static"], ["motion", "Motion"]]} onChange={mode} />}
        <span className="spring" />
        <button className={`button ghost ${cropping ? "active" : ""}`} aria-pressed={cropping} onClick={() => { pause(); setCropping(!cropping); }}><Crop size={15} />{cropping ? "Finish crop" : "Crop"}</button>
        <button className="button" disabled={!media} onClick={() => { pause(); setExporting(true); }}>Export<ChevronDown size={13} /></button>
        <button className="button accent" onClick={() => void close()}>Done</button>
        <WindowButtons />
      </header>
      <div className="workspace">
        <div className="stage" ref={box}>
          <div className="view" style={view}>
            <canvas ref={canvas} aria-label="Preview" className={selection && selection.kind !== "segment" ? "placing" : ""} onPointerDown={placeSelected} onPointerMove={placeSelected} onDoubleClick={still ? undefined : togglePlay} />
            {cropping && <CropBox crop={project.crop} area={{ left: 0, top: 0, ...view }} onChange={(crop) => change((current) => ({ ...current, crop }), "crop")} />}
          </div>
        </div>
        <Inspector project={project} change={change} selection={selection} select={choose} tab={tab} setTab={setTab} still={still} loadImage={loadImage} />
      </div>
      {!still && media && (
        <Timeline project={project} sourceLength={media.length} time={time} playing={playing} selection={selection} canUndo={history.past.length > 0} canRedo={history.future.length > 0} change={change} seek={seek} togglePlay={togglePlay} select={choose} undo={undo} redo={redo} splitHere={splitHere} addText={addText} addZoom={addZoom} />
      )}
      <AnimatePresence>
        {exporting && media && <ExportDialog key="export" item={item} media={media} project={project} composer={composer} still={still} time={live.current.time} notify={notify} onClose={() => { setExporting(false); paint(); }} />}
        {deleting && (
          <Dialog key="delete" title="Move to Recycle Bin?" onClose={() => setDeleting(false)}>
            <p>{item.name} leaves your library. You can restore it from the Recycle Bin, but its edits are lost.</p>
            <footer><button className="button" onClick={() => setDeleting(false)}>Cancel</button><button className="button danger" onClick={() => void remove()}>Move to Recycle Bin</button></footer>
          </Dialog>
        )}
      </AnimatePresence>
    </div>
  );
}

function ExportDialog({ item, media, project, composer, still, time, notify, onClose }: { item: Item; media: Media; project: Project; composer: Composer; still: boolean; time: number; notify: Notify; onClose: () => void }) {
  const natural = Math.round(Math.min(media.width * project.crop.width, media.height * project.crop.height));
  const [height, setHeight] = useState(still ? natural : [720, 1080, 1440, 2160].findLast((option) => option <= natural + 8) ?? 720);
  const [fps, setFps] = useState(60);
  const [quality, setQuality] = useState(1);
  const [progress, setProgress] = useState<number | null>(null);
  const stopper = useRef<AbortController | null>(null);
  const megabits = Math.max(3, Math.round((height / 1080) ** 2 * 16 * quality * (fps > 30 ? 1 : 0.65)));
  const fail = (error: unknown) => {
    const text = error instanceof Error ? error.message : String(error);
    notify(`Export failed: ${text}`, { bad: true });
  };
  const render = () => renderStill(project, new Composer().withImage(composer.image), media.element, media.width, media.height, time, height);
  const run = async (ask: boolean) => {
    const extension = still ? "png" : "mp4";
    const target = ask ? await chooseTarget({ defaultPath: `${item.name} edit.${extension}`, filters: [{ name: still ? "PNG image" : "MP4 video", extensions: [extension] }] }) : null;
    if (ask && !target) return;
    stopper.current = new AbortController();
    setProgress(0);
    try {
      const path = still
        ? await saveStill(await render(), item.name, target)
        : await exportVideo(item.path, item.name, project, new Composer().withImage(composer.image), { height, fps, megabits, target }, stopper.current.signal, setProgress);
      if (ask) notify("Export finished", { action: { label: "Show in folder", run: () => void api.show(path) } });
      onClose();
    } catch (error) {
      if (!stopper.current.signal.aborted) fail(error);
      setProgress(null);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": await render() })]);
      notify("Copied to the clipboard");
      onClose();
    } catch (error) {
      fail(error);
    }
  };
  const cancel = () => (progress === null ? onClose() : stopper.current?.abort());
  const [width, exact] = outputSize(project, media.width, media.height, height);
  return (
    <Dialog title={still ? "Export image" : "Export video"} onClose={cancel}>
      {progress === null ? (
        <div className="export-options">
          {!still && (
            <>
              <span>Resolution</span><Segmented id="export-height" value={height} options={[[720, "720p"], [1080, "1080p"], [1440, "1440p"], [2160, "4K"]]} onChange={setHeight} />
              <span>Frame rate</span><Segmented id="export-fps" value={fps} options={[[30, "30"], [60, "60"]]} onChange={setFps} />
              <span>Quality</span><Segmented id="export-quality" value={quality} options={[[0.5, "Small file"], [1, "Balanced"], [2, "Best"]]} onChange={setQuality} />
            </>
          )}
          {still && <><span>Size</span><Segmented id="still-size" value={height} options={[[natural, "Original"], [natural * 2, "2×"]]} onChange={setHeight} /></>}
          <p className="hint mono">{width} × {exact}{!still && `, about ${Math.max(1, Math.round((megabits * projectLength(project)) / 8))} MB`}</p>
        </div>
      ) : (
        <div className="exporting"><b className="mono">{Math.round(progress * 100)}%</b><span className="bar"><i style={{ transform: `scaleX(${progress})` }} /></span></div>
      )}
      <footer>
        {progress === null ? (
          <>
            {still && <button className="button" onClick={() => void copy()}><Copy size={14} />Copy</button>}
            <button className="button" onClick={() => void run(true)}>Save as</button>
            <button className="button accent" onClick={() => void run(false)}>Export to library</button>
          </>
        ) : <button className="button" onClick={cancel}>Cancel export</button>}
      </footer>
    </Dialog>
  );
}
