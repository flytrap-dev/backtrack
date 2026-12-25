import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as chooseFile, save as chooseTarget } from "@tauri-apps/plugin-dialog";
import { AnimatePresence } from "motion/react";
import { ChevronDown, Copy, Crop, Folder, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { WindowButtons, type Notify } from "../App";
import { api, mediaUrl, type Item } from "../api";
import { Dialog, Segmented } from "../ui";
import type { Box, Footage } from "./compose";
import { ContextMenu, type MenuState } from "./ContextMenu";
import { CropBox } from "./CropBox";
import { EFFECT_LIST } from "./effects";
import { exportVideo, renderStill, saveStill } from "./exporting";
import { Handles } from "./Handles";
import { Inspector, type Tab } from "./Inspector";
import { addEntries, menuFor, type Commands } from "./menus";
import { createProject, createSegment, createText, editItem, editSegment, findItem, freezeAt, insertSegment, LISTS, locate, newId, outputSize, projectLength, removeSelected, restoreProject, segmentLength, segmentOffset, slice, split, splitItem, transitionAt, trimToPlayhead, type AnyItem, type PictureItem, type Project, type Segment, type Selection, type SoundItem, type TextItem } from "./project";
import { Player } from "./player";
import { Reel } from "./reel";
import { extensionOf, IMAGES, nameOf, Shelf, SOUNDS, VIDEOS } from "./sources";
import { Studio } from "./studio";
import { Timeline, type Change } from "./Timeline";

interface Media { image: HTMLImageElement | null; width: number; height: number; length: number }
interface History { past: Project[]; present: Project; future: Project[] }
type Clip = { kind: "segment"; segment: Segment } | { kind: keyof typeof LISTS; item: AnyItem };

const FULL = { x: 0, y: 0, width: 1, height: 1 };
const MERGE_WINDOW = 700;
const FREEZE_LENGTH = 2;
const CENTER_PULL = 0.012;
const FRAME_GAP = 14;

async function openMedia(item: Item, shelf: Shelf): Promise<Media> {
  if (item.still) {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = mediaUrl(item.path);
    await image.decode();
    return { image, width: image.naturalWidth, height: image.naturalHeight, length: 1 };
  }
  const { video, length } = await shelf.open("");
  if (!video) throw new Error("This video could not be opened");
  return { image: null, width: video.displayWidth, height: video.displayHeight, length };
}

const soundKey = ({ segments, sounds, volume, bass, treble, even }: Project) => JSON.stringify([segments.map(({ look, motionBlur, transition, transitionLength, pictureIn, pictureOut, ...rest }) => rest), sounds, volume, bass, treble, even]);

interface Props { item: Item; notify: Notify; onClose: () => void; onRenamed: (path: string, name: string) => void }

export function Editor({ item, notify, onClose, onRenamed }: Props) {
  const [media, setMedia] = useState<Media | null>(null);
  const [history, setHistory] = useState<History>({ past: [], present: createProject(1), future: [] });
  const [selection, setSelection] = useState<Selection>(null);
  const [tab, setTab] = useState<Tab>("selected");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [still, setStill] = useState(item.still);
  const [cropping, setCropping] = useState(false);
  const [exporting, setExporting] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [name, setName] = useState(item.name);
  const [lengths, setLengths] = useState<Record<string, number>>({});
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [copied, setCopied] = useState<Clip | null>(null);
  const [loaded, setLoaded] = useState(0);
  const tools = useMemo(() => {
    const shelf = new Shelf(item.path);
    const studio = new Studio();
    studio.composer.pictures = shelf.pictures;
    return { shelf, studio, reel: new Reel(shelf.pathOf), player: new Player(shelf) };
  }, []);
  const { shelf, studio, reel, player } = tools;
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const lastEdit = useRef({ key: "", at: 0 });
  const live = useRef({ time: item.still ? 0.5 : 0, playing: false });
  const restarting = useRef(0);
  const project = history.present;
  const projectRef = useRef(project);
  projectRef.current = project;
  const length = projectLength(project);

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
      studio.composer.image = await createImageBitmap(blob);
      if (announce) change((current) => ({ ...current, background: { kind: "image", value: path }, padding: current.padding || 30 }));
    } catch {
      notify("That background image could not be opened", { bad: true });
    }
  }, [change, notify, studio]);

  const paint = useCallback(() => {
    const surface = canvas.current?.getContext("2d", { alpha: false });
    if (!surface || !media) return;
    const current = projectRef.current;
    const now = live.current.time;
    const { segment } = locate(current, now);
    const drawn = cropping ? { ...createProject(1), segments: current.segments.map((other) => ({ ...other, look: createProject(1).segments[0].look, motionBlur: 0, transition: "none" as const })), crop: FULL, shadow: 0 } : current;
    const reach = surface.canvas.width / drawn.crop.width;
    const take = (wanted: Segment, layer: 0 | 1): Footage | null => {
      const styled = drawn.segments.find((other) => other.id === wanted.id) ?? wanted;
      if (media.image) return studio.develop({ picture: media.image, width: media.width, height: media.height, stamp: 0, segment: styled }, drawn, layer, reach, now);
      const shot = reel.shot(wanted);
      if (!shot) return null;
      const taken = { picture: shot.element, width: shot.element.videoWidth, height: shot.element.videoHeight, stamp: shot.stamp, segment: styled };
      const before = layer === 0 && !live.current.playing && styled.motionBlur > 0 && !studio.isPrimed(styled, shot.stamp) ? reel.before(styled) : null;
      if (before && before.stamp < shot.stamp && shot.stamp - before.stamp < 0.1) studio.prime({ ...taken, picture: before.element, stamp: before.stamp });
      return studio.develop(taken, drawn, layer, reach, now);
    };
    const footage = take(segment, 0);
    if (!footage && lengths[segment.path] !== 0) return;
    const crossing = transitionAt(drawn, now);
    studio.composer.draw(surface, drawn, now, media.width, media.height, { current: footage, previous: crossing && take(crossing.previous, 1) });
  }, [cropping, lengths, media, reel, studio]);

  useEffect(() => {
    reel.onFrame = paint;
    reel.onSettled = paint;
  }, [paint, reel]);

  const startSound = useCallback((from: number, wait = 0) => {
    window.clearTimeout(restarting.current);
    player.stop(from);
    restarting.current = window.setTimeout(() => {
      if (!live.current.playing) return;
      void player.start(projectRef.current, from).catch((error) => notify(`Sound stopped: ${error instanceof Error ? error.message : String(error)}`, { bad: true }));
    }, wait);
  }, [notify, player]);

  const seek = useCallback((target: number) => {
    const next = Math.min(Math.max(0, target), projectLength(projectRef.current));
    live.current.time = next;
    setTime(next);
    if (media?.image) return paint();
    if (live.current.playing) return startSound(next, 70);
    reel.seek(projectRef.current, next);
    paint();
  }, [media, paint, reel, startSound]);

  const pause = useCallback(() => {
    if (!live.current.playing) return;
    live.current.playing = false;
    setPlaying(false);
    window.clearTimeout(restarting.current);
    player.stop(live.current.time);
    reel.seek(projectRef.current, live.current.time);
  }, [player, reel]);
  const togglePlay = useCallback(() => {
    if (item.still) return;
    if (live.current.playing) return pause();
    const total = projectLength(projectRef.current);
    if (live.current.time >= total - 0.05) seek(0);
    live.current.playing = true;
    setPlaying(true);
    startSound(live.current.time);
  }, [item.still, pause, seek, startSound]);

  const measure = useCallback(async (paths: string[]) => {
    const found = await Promise.all(paths.map(async (path) => {
      const effect = EFFECT_LIST.find((other) => other.path === path);
      return [path, effect?.length ?? (await shelf.open(path).then((source) => source.length, () => 0))] as const;
    }));
    setLengths((current) => ({ ...current, ...Object.fromEntries(found) }));
    return Object.fromEntries(found) as Record<string, number>;
  }, [shelf]);

  useEffect(() => {
    let active = true;
    Promise.all([openMedia(item, shelf), api.loadProject(item.path)]).then(async ([found, saved]) => {
      if (!active) return;
      const restored = restoreProject(saved, found.length);
      if (restored.background.kind === "image") await loadImage(restored.background.value, false);
      await Promise.all(['700 40px "Geist Variable"', '400 40px "Geist Variable"'].map((font) => document.fonts.load(font)));
      if (!item.still) {
        const paths = [...new Set([...restored.segments, ...restored.sounds].map((entry) => entry.path))];
        const sizes = await measure(paths);
        const missing = paths.filter((path) => sizes[path] === 0);
        if (missing.length > 0) notify(`${missing.map(nameOf).join(", ")} could not be found`, { bad: true });
      }
      await Promise.all(restored.pictures.map((picture) => shelf.image(picture.path).catch((error) => notify(String(error.message), { bad: true }))));
      if (!active) return;
      projectRef.current = restored;
      setHistory({ past: [], present: restored, future: [] });
      setMedia(found);
    }, (error) => { notify(error instanceof Error ? error.message : String(error), { bad: true }); onClose(); });
    return () => { active = false; };
  }, []);
  useEffect(() => () => {
    window.clearTimeout(restarting.current);
    player.dispose();
    reel.dispose();
    studio.dispose();
    shelf.dispose();
  }, [player, reel, shelf, studio]);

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
  }, [loaded, paint, project, view]);

  useEffect(() => {
    if (!media || live.current.playing) return;
    seek(live.current.time);
  }, [media, project.segments]);

  const heard = useMemo(() => soundKey(project), [project]);
  useEffect(() => {
    if (live.current.playing) startSound(Math.min(live.current.time, projectLength(projectRef.current)), 120);
  }, [heard, startSound]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let drawn = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - drawn < FRAME_GAP) return;
      drawn = now;
      step();
    };
    const step = () => {
      const current = projectRef.current;
      const total = projectLength(current);
      const now = Math.min(player.time, total);
      live.current.time = now;
      setTime(now);
      if (now >= total - 0.001) return pause();
      reel.follow(current, now);
      paint();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [paint, pause, player, playing, reel]);

  useEffect(() => {
    if (!media || history.past.length + history.future.length === 0) return;
    const timer = window.setTimeout(() => void api.saveProject(item.path, JSON.stringify(project)).catch((error) => notify(String(error), { bad: true })), 500);
    return () => window.clearTimeout(timer);
  }, [history, item.path, media, notify, project]);

  const span = useCallback((from: number, duration: number) => {
    const total = projectLength(projectRef.current);
    const start = Math.min(from, Math.max(0, total - Math.min(duration, 1)));
    return { id: newId(), start, end: Math.min(total, start + duration) };
  }, []);
  const choose = useCallback((next: Selection) => {
    setSelection(next);
    if (next && next.kind !== "segment") setTab("selected");
  }, []);
  const reveal = useCallback((place: { start: number; end: number }) => {
    const now = live.current.time;
    if (!live.current.playing && !item.still && (now < place.start + 0.32 || now > place.end - 0.32)) seek(Math.min((place.start + place.end) / 2, place.start + 0.35));
  }, [item.still, seek]);
  const addText = useCallback((at: number = live.current.time) => {
    const place = item.still ? { id: newId(), start: 0, end: 1 } : span(at, 3);
    change((current) => ({ ...current, texts: [...current.texts, createText(place)] }));
    choose({ kind: "text", id: place.id });
    reveal(place);
    window.setTimeout(() => document.querySelector<HTMLTextAreaElement>("#text-content")?.select(), 60);
  }, [change, choose, item.still, reveal, span]);
  const addZoom = useCallback((now: number = live.current.time) => {
    if (projectRef.current.zooms.some((zoom) => now >= zoom.start && now < zoom.end)) return notify("There is already a zoom here. Move the playhead first.", { bad: true });
    const total = projectLength(projectRef.current);
    const limit = Math.min(total, ...projectRef.current.zooms.filter((zoom) => zoom.start >= now).map((zoom) => zoom.start));
    if (limit - now < 0.4) return notify("There is not enough room for a zoom here", { bad: true });
    const place = { id: newId(), start: now, end: Math.min(limit, now + 2.5) };
    change((current) => ({ ...current, zooms: [...current.zooms, { ...place, scale: 1.8, x: 0.5, y: 0.5 }].sort((a, b) => a.start - b.start) }));
    choose({ kind: "zoom", id: place.id });
  }, [change, choose, notify]);

  const addFiles = useCallback(async (paths: string[], at: number = live.current.time) => {
    for (const path of paths) {
      const kind = extensionOf(path);
      try {
        if (IMAGES.includes(kind)) {
          await shelf.image(path);
          const place = span(at, 3);
          change((current) => ({ ...current, pictures: [...current.pictures, { ...place, path, x: 0.5, y: 0.5, size: 30, rotation: 0, opacity: 100, enter: "fade", leave: "fade" }] }));
          choose({ kind: "picture", id: place.id });
          reveal(place);
          setLoaded((count) => count + 1);
        } else if (SOUNDS.includes(kind)) {
          const sound = await shelf.audible(path);
          if (!sound) throw new Error(`${nameOf(path)} has no sound that can be played`);
          await measure([path]);
          const place = span(at, sound.length);
          change((current) => ({ ...current, sounds: [...current.sounds, { ...place, path, name: nameOf(path), offset: 0, volume: 60, soundIn: 0, soundOut: 0 }] }));
          choose({ kind: "sound", id: place.id });
        } else if (VIDEOS.includes(kind)) {
          const { video, length: duration } = await shelf.open(path);
          if (!video || !(await video.canDecode())) throw new Error(`${nameOf(path)} uses a video format that cannot be played here`);
          await measure([path]);
          const segment = createSegment({ path, start: 0, end: duration });
          change((current) => {
            const place = locate(current, at);
            return insertSegment(current, place.inside < segmentLength(place.segment) / 2 ? place.index : place.index + 1, segment);
          });
          choose({ kind: "segment", id: segment.id });
        } else {
          throw new Error(`${nameOf(path)} is not a video, picture or sound`);
        }
      } catch (error) {
        notify(error instanceof Error ? error.message : String(error), { bad: true });
      }
    }
  }, [change, choose, measure, notify, reveal, shelf, span]);
  const pick = useCallback(async (label: string, extensions: string[], at?: number) => {
    const paths = await chooseFile({ multiple: true, filters: [{ name: label, extensions }] });
    if (paths) await addFiles(paths, at);
  }, [addFiles]);
  const addPicture = useCallback((at?: number) => void pick("Pictures", IMAGES, at), [pick]);
  const addSound = useCallback((at?: number) => void pick("Sounds", SOUNDS, at), [pick]);
  const importFiles = useCallback(() => void pick("Videos", VIDEOS), [pick]);
  const addEffect = useCallback((path: string, at: number = live.current.time) => {
    const effect = EFFECT_LIST.find((other) => other.path === path)!;
    const place = span(at, effect.length);
    setLengths((current) => ({ ...current, [path]: effect.length }));
    change((current) => ({ ...current, sounds: [...current.sounds, { ...place, path, name: effect.name, offset: 0, volume: 80, soundIn: 0, soundOut: 0 }] }));
  }, [change, span]);

  useEffect(() => {
    if (item.still) return;
    const stop = getCurrentWebview().onDragDropEvent(({ payload }) => { if (payload.type === "drop") void addFiles(payload.paths); });
    return () => void stop.then((run) => run());
  }, [addFiles, item.still]);

  const splitAt = useCallback((target: Selection, at: number) => change((current) => (target && target.kind !== "segment" ? splitItem(current, target.kind, target.id, at) : split(current, at))), [change]);
  const freeze = useCallback((at: number) => {
    const [next, id] = freezeAt(projectRef.current, at, FREEZE_LENGTH);
    change(() => next);
    choose({ kind: "segment", id });
    setTab("selected");
  }, [change, choose]);
  const remove = useCallback((target: Selection) => {
    change((current) => removeSelected(current, target));
    setSelection(null);
  }, [change]);
  const grab = useCallback((target: Selection): Clip | null => {
    if (!target) return null;
    if (target.kind === "segment") {
      const segment = projectRef.current.segments.find((other) => other.id === target.id);
      return segment ? { kind: "segment", segment } : null;
    }
    const found = findItem(projectRef.current, target);
    return found ? { kind: target.kind, item: found } : null;
  }, []);
  const place = useCallback((clip: Clip | null, at: number) => {
    if (!clip) return;
    if (clip.kind === "segment") {
      const segment = { ...clip.segment, id: newId(), transition: "none" as const };
      change((current) => {
        const spot = locate(current, at);
        return insertSegment(current, spot.inside < segmentLength(spot.segment) / 2 ? spot.index : spot.index + 1, segment);
      });
      return choose({ kind: "segment", id: segment.id });
    }
    const spot = span(at, clip.item.end - clip.item.start);
    if (clip.kind === "zoom" && projectRef.current.zooms.some((zoom) => spot.start < zoom.end && spot.end > zoom.start)) return notify("There is already a zoom here. Move the playhead first.", { bad: true });
    change((current) => ({ ...current, [LISTS[clip.kind]]: [...current[LISTS[clip.kind]], { ...clip.item, ...spot }].sort((a, b) => a.start - b.start) }));
    choose({ kind: clip.kind, id: spot.id });
  }, [change, choose, notify, span]);
  const copy = useCallback((target: Selection) => setCopied((current) => grab(target) ?? current), [grab]);
  const duplicate = useCallback((target: Selection) => {
    const clip = grab(target);
    if (!clip) return;
    if (clip.kind === "segment") {
      const twin = { ...clip.segment, id: newId(), transition: "none" as const };
      change((current) => insertSegment(current, current.segments.findIndex((other) => other.id === clip.segment.id) + 1, twin));
      choose({ kind: "segment", id: twin.id });
    } else {
      place(clip, clip.item.end);
    }
  }, [change, choose, grab, place]);
  const commands: Commands = {
    change, splitAt, freeze, remove, copy, duplicate, addText, addZoom, addPicture, addSound, addEffect, importFiles,
    cut: (target) => { copy(target); remove(target); },
    paste: (at) => place(copied, at),
    canPaste: copied !== null,
    saveClip: (segment) => {
      pause();
      const start = segmentOffset(project, project.segments.indexOf(segment));
      setExporting(slice(project, start, start + segmentLength(segment)));
    },
    extractSound: (segment) => {
      const start = segmentOffset(project, project.segments.indexOf(segment));
      const sound: SoundItem = { id: newId(), start, end: start + segmentLength(segment), path: segment.path, name: segment.path ? nameOf(segment.path) : "Clip sound", offset: segment.start, volume: segment.volume, soundIn: segment.soundIn, soundOut: segment.soundOut };
      change((current) => ({ ...editSegment(current, segment.id, { volume: 0, soundIn: 0, soundOut: 0 }), sounds: [...current.sounds, sound] }));
      choose({ kind: "sound", id: sound.id });
    },
  };
  const openMenu = (event: ReactMouseEvent, target: Selection, at: number) => {
    event.preventDefault();
    event.stopPropagation();
    pause();
    choose(target);
    seek(at);
    setMenu({ x: event.clientX, y: event.clientY, entries: menuFor(project, target, at, commands) });
  };
  const closeMenu = useCallback(() => setMenu(null), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = target.matches("textarea, select, input:not([type=range]):not([type=color])");
      if (typing || exporting || deleting || menu) return;
      const key = event.key.toLowerCase();
      if (event.ctrlKey && key === "z") return event.shiftKey ? redo() : undo();
      if (event.ctrlKey && key === "y") return redo();
      if (event.altKey || still) return;
      const now = live.current.time;
      const control: Record<string, () => void> = { c: () => copy(selection), x: () => { copy(selection); remove(selection); }, v: () => place(copied, now), d: () => duplicate(selection) };
      const plain: Record<string, () => void> = {
        " ": togglePlay, s: () => splitAt(selection, now), t: () => addText(), z: () => addZoom(), f: () => freeze(now),
        q: () => change((current) => trimToPlayhead(current, now, "start")), w: () => change((current) => trimToPlayhead(current, now, "end")),
        delete: () => remove(selection), backspace: () => remove(selection), arrowleft: () => seek(now - 1 / 30), arrowright: () => seek(now + 1 / 30), home: () => seek(0), end: () => seek(length),
      };
      const action = (event.ctrlKey ? control : plain)[key];
      if (!action || (target.matches("input[type=range]") && key.startsWith("arrow"))) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addText, addZoom, change, copied, copy, deleting, duplicate, exporting, freeze, length, menu, place, redo, remove, seek, selection, splitAt, still, togglePlay, undo]);

  const pointAt = (event: ReactMouseEvent<HTMLElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height };
  };
  const isShown = (entry: { start: number; end: number }) => still && item.still ? true : live.current.time >= entry.start && live.current.time <= entry.end;
  const boxOf = (entry: TextItem | PictureItem): Box => studio.composer.boxOf(entry, canvas.current!.width, canvas.current!.height);
  const hit = (point: { x: number; y: number }): Selection => {
    const inside = (entry: TextItem | PictureItem) => {
      const area = boxOf(entry);
      const [dx, dy] = [point.x * canvas.current!.width - area.x, point.y * canvas.current!.height - area.y];
      const turn = (-area.rotation * Math.PI) / 180;
      return Math.abs(dx * Math.cos(turn) - dy * Math.sin(turn)) <= area.width / 2 && Math.abs(dx * Math.sin(turn) + dy * Math.cos(turn)) <= area.height / 2;
    };
    const text = project.texts.filter(isShown).findLast(inside);
    if (text) return { kind: "text", id: text.id };
    const picture = project.pictures.filter(isShown).findLast(inside);
    return picture ? { kind: "picture", id: picture.id } : null;
  };
  const pressPreview = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (cropping || event.button !== 0) return;
    const from = pointAt(event);
    const found = hit(from);
    const target = found ?? (selection?.kind === "zoom" ? selection : null);
    choose(target);
    const entry = findItem(project, target) as TextItem | undefined;
    if (!target || !entry || target.kind === "segment") return;
    const kind = target.kind;
    const surface = event.currentTarget;
    const grip = found ? { x: entry.x - from.x, y: entry.y - from.y } : { x: 0, y: 0 };
    const pull = (value: number) => (Math.abs(value - 0.5) < CENTER_PULL ? 0.5 : Math.min(1, Math.max(0, value)));
    const move = (next: PointerEvent) => {
      const bounds = surface.getBoundingClientRect();
      const x = pull((next.clientX - bounds.left) / bounds.width + grip.x);
      const y = pull((next.clientY - bounds.top) / bounds.height + grip.y);
      change((current) => editItem<TextItem>(current, kind, entry.id, { x, y }), `place-${entry.id}`);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    if (!found) move(event.nativeEvent);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const menuOnPreview = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    if (still || cropping) return;
    const now = live.current.time;
    openMenu(event, hit(pointAt(event)) ?? { kind: "segment", id: locate(project, now).segment.id }, now);
  };
  const framed = selection?.kind === "text" || selection?.kind === "picture" ? (findItem(project, selection) as TextItem | PictureItem | undefined) : undefined;
  const resize = (ratio: number) => {
    if (!framed) return;
    const [low, high] = selection?.kind === "text" ? [2, 40] : [2, 150];
    change((current) => editItem<TextItem>(current, selection!.kind as "text", framed.id, { size: Math.min(high, Math.max(low, Math.round(framed.size * ratio * 10) / 10)) }), `resize-${framed.id}`);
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
  const removeFile = async () => {
    setDeleting(false);
    pause();
    reel.release();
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
    if (next === "still" && (tab === "sound" || tab === "motion")) setTab("background");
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
        <button className="button" disabled={!media} onClick={() => { pause(); setExporting(project); }}>Export<ChevronDown size={13} /></button>
        <button className="button accent" onClick={() => void close()}>Done</button>
        <WindowButtons />
      </header>
      <div className="workspace">
        <div className="stage" ref={box}>
          <div className="view" style={view}>
            <canvas ref={canvas} aria-label="Preview" className={selection && selection.kind !== "segment" && selection.kind !== "sound" ? "placing" : ""} onPointerDown={pressPreview} onContextMenu={menuOnPreview} onDoubleClick={(event) => (hit(pointAt(event)) ? document.querySelector<HTMLTextAreaElement>("#text-content")?.select() : !still && togglePlay())} />
            {framed && canvas.current && !playing && !cropping && isShown(framed) && <Handles box={boxOf(framed)} scale={view.width / canvas.current.width} onResize={resize} />}
            {cropping && <CropBox crop={project.crop} area={{ left: 0, top: 0, ...view }} onChange={(crop) => change((current) => ({ ...current, crop }), "crop")} />}
          </div>
        </div>
        <Inspector project={project} time={time} change={change} selection={selection} select={choose} tab={tab} setTab={setTab} still={still} loadImage={loadImage} addText={() => addText()} addSound={() => addSound()} addEffect={addEffect} />
      </div>
      {!still && media && (
        <Timeline project={project} shelf={shelf} lengths={lengths} time={time} playing={playing} selection={selection} canUndo={history.past.length > 0} canRedo={history.future.length > 0} change={change} seek={seek} togglePlay={togglePlay} select={choose} openMenu={openMenu}
          addMenu={(event) => { const bounds = event.currentTarget.getBoundingClientRect(); setMenu({ x: bounds.left, y: bounds.bottom + 6, entries: addEntries(live.current.time, commands) }); }}
          undo={undo} redo={redo} splitHere={() => splitAt(selection, live.current.time)} addText={() => addText()} addZoom={() => addZoom()} addPicture={() => addPicture()} addSound={() => addSound()} />
      )}
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
      <AnimatePresence>
        {exporting && media && <ExportDialog key="export" item={item} media={media} project={exporting} part={exporting !== project} shelf={shelf} backdrop={studio.composer.image} still={still} time={still ? (item.still ? 0.5 : live.current.time) : 0} notify={notify} onClose={() => { setExporting(null); paint(); }} />}
        {deleting && (
          <Dialog key="delete" title="Move to Recycle Bin?" onClose={() => setDeleting(false)}>
            <p>{item.name} leaves your library. You can restore it from the Recycle Bin, but its edits are lost.</p>
            <footer><button className="button" onClick={() => setDeleting(false)}>Cancel</button><button className="button danger" onClick={() => void removeFile()}>Move to Recycle Bin</button></footer>
          </Dialog>
        )}
      </AnimatePresence>
    </div>
  );
}

function ExportDialog({ item, media, project, part, shelf, backdrop, still, time, notify, onClose }: { item: Item; media: Media; project: Project; part: boolean; shelf: Shelf; backdrop: ImageBitmap | null; still: boolean; time: number; notify: Notify; onClose: () => void }) {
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
  const render = () => renderStill(project, shelf, backdrop, media.image, media, time, height);
  const run = async (ask: boolean) => {
    const extension = still ? "png" : "mp4";
    const target = ask ? await chooseTarget({ defaultPath: `${item.name} edit.${extension}`, filters: [{ name: still ? "PNG image" : "MP4 video", extensions: [extension] }] }) : null;
    if (ask && !target) return;
    stopper.current = new AbortController();
    setProgress(0);
    try {
      const path = still
        ? await saveStill(await render(), item.name, target)
        : await exportVideo(item.name, project, shelf, backdrop, media, { height, fps, megabits, target }, stopper.current.signal, setProgress);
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
    <Dialog title={still ? "Export image" : part ? "Save as its own clip" : "Export video"} onClose={cancel}>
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
