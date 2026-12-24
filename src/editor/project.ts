export interface Segment { id: string; start: number; end: number; speed: number }
export interface TextItem { id: string; start: number; end: number; text: string; x: number; y: number; size: number; color: string; backdrop: boolean }
export interface ZoomItem { id: string; start: number; end: number; scale: number; x: number; y: number }
export interface Rect { x: number; y: number; width: number; height: number }
export type Background = { kind: "color" | "gradient" | "wallpaper" | "image"; value: string };
export type Aspect = "auto" | "16:9" | "9:16" | "1:1" | "4:3";

export interface Project {
  segments: Segment[];
  texts: TextItem[];
  zooms: ZoomItem[];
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
}

export const newId = () => crypto.randomUUID().slice(0, 8);

export function createProject(duration: number): Project {
  return {
    segments: [{ id: newId(), start: 0, end: duration, speed: 1 }],
    texts: [],
    zooms: [],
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
  };
}

export function restoreProject(text: string | null, duration: number): Project {
  const fresh = createProject(duration);
  if (!text) return fresh;
  try {
    const saved = { ...fresh, ...(JSON.parse(text) as Partial<Project>) };
    const segments = saved.segments.filter((segment) => segment.start < duration).map((segment) => ({ ...segment, end: Math.min(segment.end, duration) }));
    return { ...saved, segments: segments.length > 0 ? segments : fresh.segments };
  } catch {
    return fresh;
  }
}

export const segmentLength = (segment: Segment) => (segment.end - segment.start) / segment.speed;
export const projectLength = (project: Project) => project.segments.reduce((sum, segment) => sum + segmentLength(segment), 0);

export function locate(project: Project, time: number) {
  let offset = 0;
  for (const [index, segment] of project.segments.entries()) {
    const length = segmentLength(segment);
    if (time < offset + length || index === project.segments.length - 1) {
      const inside = Math.min(Math.max(0, time - offset), length);
      return { index, segment, offset, source: segment.start + inside * segment.speed };
    }
    offset += length;
  }
  throw new Error("The project has no footage");
}

export function split(project: Project, time: number): Project {
  const { index, segment, source } = locate(project, time);
  if (source - segment.start < 0.1 || segment.end - source < 0.1) return project;
  const segments = [...project.segments];
  segments.splice(index, 1, { ...segment, end: source }, { ...segment, id: newId(), start: source });
  return { ...project, segments };
}

export function outputSize(project: Project, width: number, height: number, target: number): [number, number] {
  const natural = (width * project.crop.width) / (height * project.crop.height);
  const [across, down] = project.aspect === "auto" ? [natural, 1] : project.aspect.split(":").map(Number);
  const ratio = across / down;
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  return ratio >= 1 ? [even(target * ratio), even(target)] : [even(target), even(target / ratio)];
}

const RAMP = 0.45;
const ease = (value: number) => (value < 0.5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2);

export function zoomAt(project: Project, time: number) {
  for (const zoom of project.zooms) {
    if (time < zoom.start || time > zoom.end) continue;
    const ramp = Math.min(RAMP, (zoom.end - zoom.start) / 2);
    const amount = ease(Math.min(1, (time - zoom.start) / ramp, (zoom.end - time) / ramp));
    return { scale: 1 + (zoom.scale - 1) * amount, x: zoom.x, y: zoom.y };
  }
  return { scale: 1, x: 0.5, y: 0.5 };
}
