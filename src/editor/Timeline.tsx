import { Film, MousePointer2, Pause, Play, Plus, Redo2, Scissors, SkipBack, SkipForward, Type, Undo2, ZoomIn, ZoomOut, ScanSearch } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { clock } from "../api";
import { projectLength, segmentLength, type Project } from "./project";

export type Selection = { kind: "segment" | "text" | "zoom"; id: string } | null;
export type Change = (edit: (project: Project) => Project, key?: string) => void;

interface Props {
  project: Project;
  sourceLength: number;
  time: number;
  playing: boolean;
  selection: Selection;
  canUndo: boolean;
  canRedo: boolean;
  change: Change;
  seek: (time: number) => void;
  togglePlay: () => void;
  select: (selection: Selection) => void;
  undo: () => void;
  redo: () => void;
  splitHere: () => void;
  addText: () => void;
  addZoom: () => void;
}

const STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
const SHORTEST = 0.2;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function Timeline(props: Props) {
  const { project, sourceLength, time, playing, selection, change, seek, select } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(800);
  const [magnify, setMagnify] = useState(1);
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

  useEffect(() => {
    const view = scroller.current;
    if (!view || !playing) return;
    const x = time * scale;
    if (x > view.scrollLeft + view.clientWidth - 60 || x < view.scrollLeft) view.scrollLeft = x - 60;
  }, [time, playing, scale]);

  const drag = (event: ReactPointerEvent, move: (seconds: number) => void) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const from = event.clientX;
    const onMove = (next: PointerEvent) => move((next.clientX - from) / scale);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const scrub = (event: ReactPointerEvent<HTMLElement>) => {
    const left = event.currentTarget.getBoundingClientRect().left;
    const start = (event.clientX - left) / scale;
    seek(clamp(start, 0, length));
    drag(event, (delta) => seek(clamp(start + delta, 0, length)));
  };

  const block = (kind: "text" | "zoom", item: { id: string; start: number; end: number }, label: string) => {
    const list = kind === "text" ? "texts" : "zooms";
    const others = (project[list] as { id: string; start: number; end: number }[]).filter((other) => other.id !== item.id);
    const floor = kind === "zoom" ? Math.max(0, ...others.filter((other) => other.end <= item.start).map((other) => other.end)) : 0;
    const ceiling = kind === "zoom" ? Math.min(length, ...others.filter((other) => other.start >= item.end).map((other) => other.start)) : length;
    const place = (start: number, end: number) => change((current) => ({ ...current, [list]: (current[list] as { id: string }[]).map((other) => (other.id === item.id ? { ...other, start, end } : other)) }), `move-${item.id}`);
    const width = item.end - item.start;
    const chosen = selection?.id === item.id;
    return (
      <div key={item.id} className={`block ${kind} ${chosen ? "chosen" : ""}`} style={{ left: item.start * scale, width: Math.max(10, width * scale) }}
        onPointerDown={(event) => { select({ kind, id: item.id }); drag(event, (delta) => { const start = clamp(item.start + delta, floor, Math.max(floor, ceiling - width)); place(start, start + width); }); }}>
        <i onPointerDown={(event) => drag(event, (delta) => place(clamp(item.start + delta, floor, item.end - SHORTEST), item.end))} />
        <span className="clip-text">{label}</span>
        <i onPointerDown={(event) => drag(event, (delta) => place(item.start, clamp(item.end + delta, item.start + SHORTEST, ceiling)))} />
      </div>
    );
  };

  let offset = 0;
  return (
    <section className="timeline" aria-label="Timeline">
      <div className="tools">
        <button className={`tool ${selection ? "" : "active"}`} title="Select" aria-label="Select" onClick={() => select(null)}><MousePointer2 size={17} /></button>
        <button className="tool" title="Split (S)" aria-label="Split at playhead" onClick={props.splitHere}><Scissors size={17} /></button>
        <hr />
        <button className="tool" title="Add text (T)" aria-label="Add text" onClick={props.addText}><Type size={17} /></button>
        <button className="tool" title="Add zoom (Z)" aria-label="Add zoom" onClick={props.addZoom}><ScanSearch size={17} /></button>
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
        <input type="range" aria-label="Timeline zoom" min={1} max={20} step={0.1} value={magnify} onChange={(event) => setMagnify(Number(event.target.value))} />
        <button className="tool" aria-label="Zoom timeline in" onClick={() => setMagnify(Math.min(20, magnify * 1.5))}><ZoomIn size={16} /></button>
      </div>
      <div className="tracks" ref={scroller}>
        <div className="tracks-inner" style={{ width: length * scale + 26 }}>
          <div className="ruler" onPointerDown={scrub}>{marks.map((mark) => <span key={mark} className="mono" style={{ left: mark * scale }}>{clock(mark, step < 1)}</span>)}</div>
          <div className="track" onPointerDown={scrub}>
            {project.texts.map((item) => block("text", item, item.text))}
            {project.texts.length === 0 && <button onPointerDown={(event) => event.stopPropagation()} onClick={props.addText}><Plus size={14} />Add text</button>}
          </div>
          <div className="track" onPointerDown={scrub}>
            {project.zooms.map((item) => block("zoom", item, `${item.scale.toFixed(1)}×`))}
            {project.zooms.length === 0 && <button onPointerDown={(event) => event.stopPropagation()} onClick={props.addZoom}><Plus size={14} />Add zoom</button>}
          </div>
          <div className="track footage">
            {project.segments.map((segment, index) => {
              const width = segmentLength(segment);
              const left = offset;
              offset += width;
              const before = project.segments[index - 1]?.end ?? 0;
              const after = project.segments[index + 1]?.start ?? sourceLength;
              const trim = (start: number, end: number) => change((current) => ({ ...current, segments: current.segments.map((other) => (other.id === segment.id ? { ...other, start, end } : other)) }), `trim-${segment.id}`);
              return (
                <div key={segment.id} className={`block segment ${selection?.id === segment.id ? "chosen" : ""}`} style={{ left: left * scale, width: Math.max(8, width * scale - 2) }}
                  onPointerDown={(event) => { select({ kind: "segment", id: segment.id }); const start = left + (event.clientX - event.currentTarget.getBoundingClientRect().left) / scale; seek(clamp(start, 0, length)); drag(event, (delta) => seek(clamp(start + delta, 0, length))); }}>
                  <i onPointerDown={(event) => { select({ kind: "segment", id: segment.id }); drag(event, (delta) => trim(clamp(segment.start + delta * segment.speed, before, segment.end - SHORTEST), segment.end)); }} />
                  <span className="mono"><Film size={13} />{width.toFixed(1)}s<b>{segment.speed}×</b></span>
                  <i onPointerDown={(event) => { select({ kind: "segment", id: segment.id }); drag(event, (delta) => trim(segment.start, clamp(segment.end + delta * segment.speed, segment.start + SHORTEST, after))); }} />
                </div>
              );
            })}
          </div>
          <div className="playhead" style={{ transform: `translateX(${time * scale}px)` }}><i /></div>
        </div>
      </div>
    </section>
  );
}
