import { AudioLines, Film, ImagePlus, Music, Pause, Play, Plus, Redo2, ScanSearch, Scissors, SkipBack, SkipForward, Snowflake, Type, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { memo, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { clock } from "../api";
import { editItem, editSegment, LISTS, moveSegment, projectLength, segmentLength, SHORTEST, type AnyItem, type ItemKind, type Project, type Segment, type Selection, type SoundItem } from "./project";
import { wavePeak, type Shelf } from "./sources";

export type Change = (edit: (project: Project) => Project, key?: string) => void;

interface Props {
  project: Project;
  shelf: Shelf;
  lengths: Record<string, number>;
  time: number;
  playing: boolean;
  selection: Selection;
  canUndo: boolean;
  canRedo: boolean;
  change: Change;
  seek: (time: number) => void;
  togglePlay: () => void;
  select: (selection: Selection) => void;
  openMenu: (event: ReactMouseEvent, selection: Selection, time: number) => void;
  addMenu: (event: ReactMouseEvent) => void;
  undo: () => void;
  redo: () => void;
  splitHere: () => void;
  addText: () => void;
  addZoom: () => void;
  addPicture: () => void;
  addSound: () => void;
}

const STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
const SNAP = 7;
const REORDER = 8;
const WIDEST = 4000;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function lanes<T extends { start: number; end: number }>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (const item of [...items].sort((a, b) => a.start - b.start)) {
    const row = rows.find((candidate) => candidate.at(-1)!.end <= item.start + 0.001);
    if (row) row.push(item);
    else rows.push([item]);
  }
  return rows;
}

const Wave = memo(function Wave({ shelf, path, length, from, to, width, height, strip }: { shelf: Shelf; path: string; length: number; from: number; to: number; width: number; height: number; strip: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [frames, setFrames] = useState<HTMLCanvasElement[]>([]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      if (strip) {
        const found = await shelf.strip(path).catch(() => []);
        if (active) setFrames(found);
      }
      const wave = await shelf.wave(path).catch(() => null);
      if (active) setPeaks(wave);
    };
    void load();
    return () => { active = false; };
  }, [path, shelf, strip]);
  const across = Math.round(clamp(width, 1, WIDEST));
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, across, height);
    const floor = strip ? 16 : height;
    if (frames.length > 0) {
      const tile = (((height - floor) * 16) / 9) * (across / width);
      const total = Math.max(0.01, length);
      for (let x = 0; x < across; x += tile) {
        const moment = from + ((x + tile / 2) / across) * (to - from);
        const frame = frames[clamp(Math.floor((moment / total) * frames.length), 0, frames.length - 1)];
        context.drawImage(frame, x, 0, tile, height - floor);
      }
    }
    if (!peaks) return;
    context.fillStyle = "rgba(255,255,255,0.72)";
    const share = (to - from) / across;
    for (let x = 0; x < across; x += 3) {
      const tall = Math.max(1, Math.sqrt(Math.min(1, wavePeak(peaks, from + x * share, from + (x + 3) * share))) * (floor - 3));
      context.fillRect(x, height - 1 - tall, 2, tall);
    }
  }, [across, frames, from, height, length, peaks, strip, to, width]);
  return <canvas ref={canvas} className="wave" width={across} height={height} />;
});

export function Timeline(props: Props) {
  const { project, shelf, lengths, time, playing, selection, change, seek, select, openMenu } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(800);
  const [magnify, setMagnify] = useState(1);
  const [carried, setCarried] = useState<{ id: string; shift: number } | null>(null);
  useEffect(() => {
    if (!scroller.current) return;
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(scroller.current);
    return () => observer.disconnect();
  }, []);
  const length = projectLength(project);
  const scale = ((room - 44) / Math.max(length, 0.5)) * magnify;
  const step = STEPS.find((value) => value * scale >= 86) ?? 600;
  const marks = Array.from({ length: Math.floor(length / step) + 1 }, (_, index) => index * step);
  const edges = project.segments.reduce<number[]>((all, segment) => [...all, all.at(-1)! + segmentLength(segment)], [0]);

  useEffect(() => {
    const view = scroller.current;
    if (!view || !playing) return;
    const x = time * scale;
    if (x > view.scrollLeft + view.clientWidth - 60 || x < view.scrollLeft) view.scrollLeft = x - 60;
  }, [time, playing, scale]);

  useEffect(() => {
    const view = scroller.current;
    if (!view) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        event.preventDefault();
        setMagnify((current) => clamp(current * (event.deltaY < 0 ? 1.2 : 1 / 1.2), 1, 20));
      } else if (event.shiftKey || view.scrollHeight <= view.clientHeight) {
        event.preventDefault();
        view.scrollLeft += event.deltaY + event.deltaX;
      }
    };
    view.addEventListener("wheel", onWheel, { passive: false });
    return () => view.removeEventListener("wheel", onWheel);
  }, []);

  const drag = (event: ReactPointerEvent, move: (seconds: number, pixels: number) => void, done?: () => void) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const from = event.clientX;
    const onMove = (next: PointerEvent) => move((next.clientX - from) / scale, next.clientX - from);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      done?.();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const scrub = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const left = event.currentTarget.getBoundingClientRect().left;
    const start = (event.clientX - left) / scale;
    select(null);
    seek(clamp(start, 0, length));
    drag(event, (delta) => seek(clamp(start + delta, 0, length)));
  };
  const timeAt = (event: ReactMouseEvent) => {
    const inner = scroller.current!.firstElementChild!.getBoundingClientRect();
    return clamp((event.clientX - inner.left) / scale, 0, length);
  };
  const snapper = (id: string) => {
    const others = Object.values(LISTS).flatMap((list) => (project[list] as AnyItem[]).filter((item) => item.id !== id).flatMap((item) => [item.start, item.end]));
    const points = [time, ...edges, ...others];
    return (value: number) => {
      const near = points.reduce((best, point) => (Math.abs(point - value) < Math.abs(best - value) ? point : best), Infinity);
      return Math.abs(near - value) * scale < SNAP ? near : value;
    };
  };

  const knob = (side: "left" | "right", value: number, limit: number, set: (value: number) => void) => (
    <u className={side} style={{ [side]: Math.min(value, limit) * scale }} title={side === "left" ? "Fade in sound" : "Fade out sound"}
      onPointerDown={(event) => drag(event, (delta) => { const next = clamp(Math.min(value, limit) + (side === "left" ? delta : -delta), 0, limit); set(next < 0.04 ? 0 : next); })} />
  );
  const ramps = (soundIn: number, soundOut: number) => (
    <>
      {soundIn > 0 && <s className="left" style={{ width: soundIn * scale }} />}
      {soundOut > 0 && <s className="right" style={{ width: soundOut * scale }} />}
    </>
  );

  const block = (kind: ItemKind, item: AnyItem, label: string) => {
    const others = (project[LISTS[kind]] as AnyItem[]).filter((other) => other.id !== item.id);
    const alone = kind === "zoom";
    const floor = alone ? Math.max(0, ...others.filter((other) => other.end <= item.start + 0.001).map((other) => other.end)) : 0;
    const ceiling = alone ? Math.min(length, ...others.filter((other) => other.start >= item.end - 0.001).map((other) => other.start)) : length;
    const sound = kind === "sound" ? (item as SoundItem) : null;
    const spare = sound ? (lengths[sound.path] ?? Infinity) - sound.offset : Infinity;
    const place = (values: Partial<SoundItem>) => change((current) => editItem(current, kind, item.id, values), `move-${item.id}`);
    const width = item.end - item.start;
    const snap = snapper(item.id);
    const chosen = selection?.id === item.id;
    const shift = (delta: number) => {
      const target = item.start + delta;
      const [head, tail] = [snap(target), snap(target + width) - width];
      const start = clamp(Math.abs(head - target) > 0 && (tail === target || Math.abs(head - target) <= Math.abs(tail - target)) ? head : tail, floor, Math.max(floor, ceiling - width));
      place({ start, end: start + width });
    };
    const lead = (delta: number) => {
      const start = clamp(snap(item.start + delta), Math.max(floor, sound ? item.start - sound.offset : floor), item.end - SHORTEST);
      place(sound ? { start, offset: sound.offset + start - item.start } : { start });
    };
    return (
      <div key={item.id} className={`block ${kind} ${chosen ? "chosen" : ""}`} style={{ left: item.start * scale, width: Math.max(10, width * scale) }}
        onContextMenu={(event) => openMenu(event, { kind, id: item.id }, timeAt(event))}
        onPointerDown={(event) => { if (event.button !== 0) return; select({ kind, id: item.id }); drag(event, shift); }}>
        {sound && <Wave shelf={shelf} path={sound.path} length={lengths[sound.path] ?? 0} from={sound.offset} to={sound.offset + width} width={width * scale} height={28} strip={false} />}
        {sound && ramps(sound.soundIn, sound.soundOut)}
        <i onPointerDown={(event) => drag(event, lead)} />
        <span className="clip-text">{label}</span>
        <i onPointerDown={(event) => drag(event, (delta) => place({ end: clamp(snap(item.end + delta), item.start + SHORTEST, Math.min(ceiling, item.start + spare)) }))} />
        {sound && chosen && knob("left", sound.soundIn, width - sound.soundOut, (soundIn) => place({ soundIn }))}
        {sound && chosen && knob("right", sound.soundOut, width - sound.soundIn, (soundOut) => place({ soundOut }))}
      </div>
    );
  };

  const footage = (segment: Segment, index: number) => {
    const width = segmentLength(segment);
    const left = edges[index];
    const limit = lengths[segment.path] ?? segment.end;
    const edit = (values: Partial<Segment>) => change((current) => editSegment(current, segment.id, values), `trim-${segment.id}`);
    const chosen = selection?.id === segment.id;
    const trimEnd = (delta: number) => edit(segment.freeze ? { freeze: Math.max(SHORTEST, segment.freeze + delta) } : { end: clamp(segment.end + delta * segment.speed, segment.start + SHORTEST * segment.speed, limit) });
    const press = (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      select({ kind: "segment", id: segment.id });
      seek(timeAt(event));
      let target = index;
      drag(event, (delta, pixels) => {
        if (project.segments.length === 1 || Math.abs(pixels) < REORDER) return;
        setCarried({ id: segment.id, shift: pixels });
        const middle = left + width / 2 + delta;
        target = clamp(edges.slice(1).filter((edge) => middle > edge).length, 0, project.segments.length - 1);
      }, () => {
        setCarried(null);
        if (target !== index) change((current) => moveSegment(current, segment.id, target));
      });
    };
    const missing = lengths[segment.path] === 0;
    return (
      <div key={segment.id} className={`block segment ${chosen ? "chosen" : ""} ${segment.freeze ? "frozen" : ""} ${carried?.id === segment.id ? "carried" : ""}`}
        style={{ left: left * scale, width: Math.max(8, width * scale - 2), translate: carried?.id === segment.id ? `${carried.shift}px` : undefined }}
        onContextMenu={(event) => openMenu(event, { kind: "segment", id: segment.id }, timeAt(event))} onPointerDown={press}>
        {!segment.freeze && !missing && <Wave shelf={shelf} path={segment.path} length={limit} from={segment.start} to={segment.end} width={width * scale - 2} height={56} strip />}
        {ramps(segment.soundIn, segment.soundOut)}
        {!segment.freeze ? <i onPointerDown={(event) => { select({ kind: "segment", id: segment.id }); drag(event, (delta) => edit({ start: clamp(segment.start + delta * segment.speed, 0, segment.end - SHORTEST * segment.speed) })); }} /> : <i className="fixed" />}
        <span className="mono">{segment.freeze ? <Snowflake size={12} /> : <Film size={12} />}{missing ? "File missing" : `${width.toFixed(1)}s`}{segment.speed !== 1 && !segment.freeze && <b>{Number(segment.speed.toFixed(2))}×</b>}</span>
        <i onPointerDown={(event) => { select({ kind: "segment", id: segment.id }); drag(event, trimEnd); }} />
        {segment.transition !== "none" && index > 0 && <em style={{ width: Math.min(width, segment.transitionLength) * scale }} title="Transition" />}
        {chosen && !segment.freeze && knob("left", segment.soundIn, width - segment.soundOut, (soundIn) => edit({ soundIn }))}
        {chosen && !segment.freeze && knob("right", segment.soundOut, width - segment.soundIn, (soundOut) => edit({ soundOut }))}
      </div>
    );
  };
  const rows = (kind: ItemKind, items: AnyItem[], label: (item: AnyItem) => string) => lanes(items).map((row, index) => (
    <div key={`${kind}-${index}`} className="track" onPointerDown={scrub}>{row.map((item) => block(kind, item, label(item)))}</div>
  ));
  const empty = (label: string, add: () => void) => <div className="track" onPointerDown={scrub}><button onPointerDown={(event) => event.stopPropagation()} onClick={add}><Plus size={14} />{label}</button></div>;

  return (
    <section className="timeline" aria-label="Timeline">
      <div className="tools">
        <button className="tool" title="Add to timeline" aria-label="Add to timeline" onClick={props.addMenu}><Plus size={18} /></button>
        <button className="tool" title="Split (S)" aria-label="Split at playhead" onClick={props.splitHere}><Scissors size={17} /></button>
        <hr />
        <button className="tool" title="Add text (T)" aria-label="Add text" onClick={props.addText}><Type size={17} /></button>
        <button className="tool" title="Add zoom (Z)" aria-label="Add zoom" onClick={props.addZoom}><ScanSearch size={17} /></button>
        <button className="tool" title="Add picture" aria-label="Add picture" onClick={props.addPicture}><ImagePlus size={17} /></button>
        <button className="tool" title="Add music" aria-label="Add music" onClick={props.addSound}><Music size={17} /></button>
        <div className="transport">
          <span className="mono">{clock(time, true)}</span>
          <button className="tool" title="Go to start" aria-label="Go to start" onClick={() => seek(0)}><SkipBack size={17} fill="currentColor" /></button>
          <button className="tool" title="Play or pause (Space)" aria-label={playing ? "Pause" : "Play"} onClick={props.togglePlay}>{playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button>
          <button className="tool" title="Go to end" aria-label="Go to end" onClick={() => seek(length)}><SkipForward size={17} fill="currentColor" /></button>
          <span className="mono">{clock(length, true)}</span>
        </div>
        <button className="tool" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!props.canUndo} onClick={props.undo}><Undo2 size={17} /></button>
        <button className="tool" title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!props.canRedo} onClick={props.redo}><Redo2 size={17} /></button>
        <hr />
        <button className="tool" aria-label="Zoom timeline out" onClick={() => setMagnify(Math.max(1, magnify / 1.5))}><ZoomOut size={16} /></button>
        <input type="range" aria-label="Timeline zoom" title="Ctrl + scroll" min={1} max={20} step={0.1} value={magnify} onChange={(event) => setMagnify(Number(event.target.value))} />
        <button className="tool" aria-label="Zoom timeline in" onClick={() => setMagnify(Math.min(20, magnify * 1.5))}><ZoomIn size={16} /></button>
      </div>
      <div className="tracks" ref={scroller} onContextMenu={(event) => openMenu(event, null, timeAt(event))}>
        <div className="tracks-inner" style={{ width: length * scale + 26 }}>
          <div className="ruler" onPointerDown={scrub}>{marks.map((mark) => <span key={mark} className="mono" style={{ left: mark * scale }}>{clock(mark, step < 1)}</span>)}</div>
          {project.texts.length > 0 ? rows("text", project.texts, (item) => ("text" in item ? item.text : "")) : empty("Add text", props.addText)}
          {rows("picture", project.pictures, () => "Picture")}
          {project.zooms.length > 0 && rows("zoom", project.zooms, (item) => ("scale" in item ? `${item.scale.toFixed(1)}×` : ""))}
          <div className="track footage">{project.segments.map(footage)}</div>
          {project.sounds.length > 0 ? rows("sound", project.sounds, (item) => ("name" in item ? item.name : "")) : <div className="track" onPointerDown={scrub}><button onPointerDown={(event) => event.stopPropagation()} onClick={props.addSound}><AudioLines size={14} />Add music</button></div>}
          <div className="playhead" style={{ transform: `translateX(${time * scale}px)` }}><i /></div>
        </div>
      </div>
    </section>
  );
}
