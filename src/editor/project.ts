export interface Look { exposure: number; contrast: number; saturation: number; warmth: number; tint: number; fade: number; sharpness: number; vignette: number; grain: number }
export type TransitionKind = "none" | "dissolve" | "black" | "white" | "slide" | "zoom" | "blur";
export interface Segment {
  id: string;
  path: string;
  start: number;
  end: number;
  speed: number;
  freeze: number;
  volume: number;
  soundIn: number;
  soundOut: number;
  pictureIn: number;
  pictureOut: number;
  transition: TransitionKind;
  transitionLength: number;
  look: Look;
  motionBlur: number;
}
export type Entrance = "none" | "fade" | "pop" | "rise" | "slide" | "type";
export interface TextItem {
  id: string;
  start: number;
  end: number;
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
  font: string;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
  spacing: number;
  rotation: number;
  opacity: number;
  outline: number;
  outlineColor: string;
  shadow: number;
  glow: number;
  backdrop: boolean;
  backdropColor: string;
  enter: Entrance;
  leave: Entrance;
}
export interface ZoomItem { id: string; start: number; end: number; scale: number; x: number; y: number }
export interface PictureItem { id: string; start: number; end: number; path: string; x: number; y: number; size: number; rotation: number; opacity: number; enter: Entrance; leave: Entrance }
export interface SoundItem { id: string; start: number; end: number; path: string; name: string; offset: number; volume: number; soundIn: number; soundOut: number }
export interface Rect { x: number; y: number; width: number; height: number }
export type Background = { kind: "color" | "gradient" | "wallpaper" | "image"; value: string };
export type Aspect = "auto" | "16:9" | "9:16" | "1:1" | "4:3";

export interface Project {
  segments: Segment[];
  texts: TextItem[];
  zooms: ZoomItem[];
  pictures: PictureItem[];
  sounds: SoundItem[];
  crop: Rect;
  aspect: Aspect;
  background: Background;
  padding: number;
  blur: number;
  noise: number;
  radius: number;
  border: number;
  borderColor: string;
  shadow: number;
  volume: number;
  bass: number;
  treble: number;
  even: boolean;
  blurSamples: number;
  sharpHud: boolean;
}

export type ItemKind = "text" | "zoom" | "picture" | "sound";
export type Selection = { kind: "segment" | ItemKind; id: string } | null;
export type Timed = { id: string; start: number; end: number };
export type AnyItem = TextItem | ZoomItem | PictureItem | SoundItem;
export const LISTS = { text: "texts", zoom: "zooms", picture: "pictures", sound: "sounds" } as const;
const ITEM_KINDS = Object.keys(LISTS) as ItemKind[];

export const SHORTEST = 0.1;
export const NEUTRAL: Look = { exposure: 0, contrast: 0, saturation: 0, warmth: 0, tint: 0, fade: 0, sharpness: 0, vignette: 0, grain: 0 };
export const newId = () => crypto.randomUUID().slice(0, 8);

const SEGMENT: Omit<Segment, "id" | "start" | "end"> = { path: "", speed: 1, freeze: 0, volume: 100, soundIn: 0, soundOut: 0, pictureIn: 0, pictureOut: 0, transition: "none", transitionLength: 0.5, look: NEUTRAL, motionBlur: 0 };
const TEXT: Omit<TextItem, "id" | "start" | "end"> = {
  text: "Your text", x: 0.5, y: 0.82, size: 6, color: "#ffffff", font: "Geist Variable", bold: true, italic: false, align: "center", spacing: 0, rotation: 0, opacity: 100,
  outline: 0, outlineColor: "#000000", shadow: 0, glow: 0, backdrop: true, backdropColor: "#0c0d10", enter: "fade", leave: "fade",
};
export const createSegment = (values: Partial<Segment> & { start: number; end: number }): Segment => ({ ...SEGMENT, ...values, look: { ...NEUTRAL, ...values.look }, id: values.id ?? newId() });
export const createText = (values: Partial<TextItem> & Timed): TextItem => ({ ...TEXT, ...values });

export function createProject(duration: number): Project {
  return {
    segments: [createSegment({ start: 0, end: duration })],
    texts: [],
    zooms: [],
    pictures: [],
    sounds: [],
    crop: { x: 0, y: 0, width: 1, height: 1 },
    aspect: "auto",
    background: { kind: "wallpaper", value: "tide" },
    padding: 0,
    blur: 0,
    noise: 0,
    radius: 0,
    border: 0,
    borderColor: "#ffffff",
    shadow: 40,
    volume: 100,
    bass: 0,
    treble: 0,
    even: false,
    blurSamples: 16,
    sharpHud: true,
  };
}

export function restoreProject(text: string | null, duration: number): Project {
  const fresh = createProject(duration);
  if (!text) return fresh;
  try {
    const saved = { ...fresh, ...(JSON.parse(text) as Partial<Project>) };
    const segments = saved.segments
      .map(createSegment)
      .filter((segment) => segment.path !== "" || segment.start < duration)
      .map((segment) => (segment.path === "" ? { ...segment, end: Math.min(segment.end, duration) } : segment));
    return { ...saved, texts: saved.texts.map(createText), segments: segments.length > 0 ? segments : fresh.segments };
  } catch {
    return fresh;
  }
}

export const segmentLength = (segment: Segment) => segment.freeze || (segment.end - segment.start) / segment.speed;
export const projectLength = (project: Project) => project.segments.reduce((sum, segment) => sum + segmentLength(segment), 0);
export const segmentOffset = (project: Project, index: number) => project.segments.slice(0, index).reduce((sum, segment) => sum + segmentLength(segment), 0);
export const isNeutral = (look: Look) => Object.values(look).every((value) => value === 0);
export const joins = (before: Segment | undefined, after: Segment | undefined) =>
  !!before && !!after && !before.freeze && !after.freeze && before.path === after.path && before.speed === after.speed && Math.abs(before.end - after.start) < 0.002;

export function locate(project: Project, time: number) {
  let offset = 0;
  for (const [index, segment] of project.segments.entries()) {
    const length = segmentLength(segment);
    if (time < offset + length || index === project.segments.length - 1) {
      const inside = Math.min(Math.max(0, time - offset), length);
      return { index, segment, offset, inside, source: segment.freeze ? segment.start : segment.start + inside * segment.speed };
    }
    offset += length;
  }
  throw new Error("The project has no footage");
}

export function transitionAt(project: Project, time: number) {
  const { index, segment, inside } = locate(project, time);
  if (index === 0 || segment.transition === "none") return null;
  const length = Math.min(segment.transitionLength, segmentLength(segment));
  return inside < length ? { kind: segment.transition, progress: inside / length, previous: project.segments[index - 1] } : null;
}

export function split(project: Project, time: number): Project {
  const { index, segment, source, inside } = locate(project, time);
  if (inside < SHORTEST || segmentLength(segment) - inside < SHORTEST) return project;
  const rest = segmentLength(segment) - inside;
  const left = { ...segment, soundIn: Math.min(segment.soundIn, inside), pictureIn: Math.min(segment.pictureIn, inside), soundOut: 0, pictureOut: 0, ...(segment.freeze ? { freeze: inside } : { end: source }) };
  const right: Segment = { ...segment, id: newId(), soundIn: 0, pictureIn: 0, soundOut: Math.min(segment.soundOut, rest), pictureOut: Math.min(segment.pictureOut, rest), transition: "none", ...(segment.freeze ? { freeze: segment.freeze - inside } : { start: source }) };
  const segments = [...project.segments];
  segments.splice(index, 1, left, right);
  return { ...project, segments };
}

export function findItem(project: Project, selection: Selection): AnyItem | undefined {
  if (!selection || selection.kind === "segment") return undefined;
  return (project[LISTS[selection.kind]] as AnyItem[]).find((item) => item.id === selection.id);
}

export function editItem<T extends AnyItem>(project: Project, kind: ItemKind, id: string, values: Partial<T>): Project {
  const list = LISTS[kind];
  return { ...project, [list]: (project[list] as AnyItem[]).map((item) => (item.id === id ? { ...item, ...values } : item)) };
}

export const editSegment = (project: Project, id: string, values: Partial<Segment>): Project => ({ ...project, segments: project.segments.map((segment) => (segment.id === id ? { ...segment, ...values } : segment)) });

export function splitItem(project: Project, kind: ItemKind, id: string, time: number): Project {
  const item = findItem(project, { kind, id });
  if (!item || time - item.start < SHORTEST || item.end - time < SHORTEST) return project;
  const list = LISTS[kind];
  const left = { ...item, end: time };
  const right = { ...item, id: newId(), start: time };
  if ("offset" in right && "offset" in left) {
    right.offset += time - item.start;
    right.soundIn = 0;
    left.soundOut = 0;
  }
  return { ...project, [list]: (project[list] as AnyItem[]).flatMap((other) => (other.id === id ? [left, right] : [other])) };
}

function shiftAfter(project: Project, from: number, amount: number): Project {
  const lists = ITEM_KINDS.map((kind) => {
    const list = LISTS[kind];
    return [list, (project[list] as AnyItem[]).map((item) => (item.start >= from - 0.001 ? { ...item, start: Math.max(0, item.start + amount), end: Math.max(SHORTEST, item.end + amount) } : item))];
  });
  return { ...project, ...Object.fromEntries(lists) };
}

export function removeSelected(project: Project, selection: Selection): Project {
  if (!selection) return project;
  if (selection.kind !== "segment") {
    const list = LISTS[selection.kind];
    return { ...project, [list]: (project[list] as AnyItem[]).filter((item) => item.id !== selection.id) };
  }
  const index = project.segments.findIndex((segment) => segment.id === selection.id);
  if (index < 0 || project.segments.length === 1) return project;
  const length = segmentLength(project.segments[index]);
  const end = segmentOffset(project, index) + length;
  return shiftAfter({ ...project, segments: project.segments.filter((segment) => segment.id !== selection.id) }, end, -length);
}

export function insertSegment(project: Project, index: number, segment: Segment): Project {
  const segments = [...project.segments];
  segments.splice(index, 0, segment);
  return shiftAfter({ ...project, segments }, segmentOffset(project, index), segmentLength(segment));
}

export function freezeAt(project: Project, time: number, length: number): [Project, string] {
  const place = locate(project, time);
  const frame = createSegment({ path: place.segment.path, start: place.source, end: place.source, freeze: length, look: place.segment.look });
  const cut = split(project, time);
  const index = cut !== project || place.inside >= segmentLength(place.segment) / 2 ? place.index + 1 : place.index;
  return [insertSegment(cut, index, frame), frame.id];
}

export function moveSegment(project: Project, id: string, to: number): Project {
  const from = project.segments.findIndex((segment) => segment.id === id);
  if (from < 0 || from === to || to < 0 || to >= project.segments.length) return project;
  const segments = [...project.segments];
  segments.splice(to, 0, ...segments.splice(from, 1));
  return { ...project, segments };
}

export function trimToPlayhead(project: Project, time: number, side: "start" | "end"): Project {
  const { segment, source, inside, offset } = locate(project, time);
  const length = segmentLength(segment);
  if (side === "start") {
    if (inside < 0.001 || length - inside < SHORTEST) return project;
    return shiftAfter(editSegment(project, segment.id, segment.freeze ? { freeze: length - inside } : { start: source }), time, -inside);
  }
  if (inside < SHORTEST || length - inside < 0.001) return project;
  return shiftAfter(editSegment(project, segment.id, segment.freeze ? { freeze: inside } : { end: source }), offset + length, inside - length);
}

export function slice(project: Project, from: number, to: number): Project {
  let offset = 0;
  const segments: Segment[] = [];
  for (const segment of project.segments) {
    const length = segmentLength(segment);
    const [begin, end] = [Math.max(from, offset) - offset, Math.min(to, offset + length) - offset];
    if (end - begin > 0.001) {
      const first = segments.length === 0;
      segments.push({ ...segment, ...(segment.freeze ? { freeze: end - begin } : { start: segment.start + begin * segment.speed, end: segment.start + end * segment.speed }), transition: first ? "none" : segment.transition });
    }
    offset += length;
  }
  const lists = ITEM_KINDS.map((kind) => {
    const list = LISTS[kind];
    const kept = (project[list] as AnyItem[]).filter((item) => item.end > from && item.start < to).map((item) => {
      const start = Math.max(item.start, from);
      const moved = { ...item, start: start - from, end: Math.min(item.end, to) - from };
      if ("offset" in moved) moved.offset += start - item.start;
      return moved;
    });
    return [list, kept];
  });
  return { ...project, ...Object.fromEntries(lists), segments };
}

export function outputSize(project: Project, width: number, height: number, target: number): [number, number] {
  const natural = (width * project.crop.width) / (height * project.crop.height);
  const [across, down] = project.aspect === "auto" ? [natural, 1] : project.aspect.split(":").map(Number);
  const ratio = across / down;
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  return ratio >= 1 ? [even(target * ratio), even(target)] : [even(target), even(target / ratio)];
}

const RAMP = 0.45;
export const ease = (value: number) => (value < 0.5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2);

export function zoomAt(project: Project, time: number) {
  for (const zoom of project.zooms) {
    if (time < zoom.start || time > zoom.end) continue;
    const ramp = Math.min(RAMP, (zoom.end - zoom.start) / 2);
    const amount = ease(Math.min(1, (time - zoom.start) / ramp, (zoom.end - time) / ramp));
    return { scale: 1 + (zoom.scale - 1) * amount, x: zoom.x, y: zoom.y };
  }
  return { scale: 1, x: 0.5, y: 0.5 };
}
