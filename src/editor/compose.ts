import type { Picture } from "./develop";
import { ease, locate, segmentLength, transitionAt, zoomAt, type Background, type Entrance, type PictureItem, type Project, type Rect, type TextItem, type TransitionKind } from "./project";

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export interface Footage { picture: Picture; width: number; height: number }
export interface Scene { current: Footage | null; previous: Footage | null }
export interface Box { x: number; y: number; width: number; height: number; rotation: number }

export const FONTS = ["Geist Variable", "Segoe UI", "Arial", "Arial Black", "Bahnschrift", "Impact", "Trebuchet MS", "Verdana", "Georgia", "Times New Roman", "Consolas", "Comic Sans MS", "Segoe Script", "Ink Free"];
const ENTER_TIME = 0.3;
const TYPE_TIME = 0.045;
const ZOOM_SAMPLES = 8;
const LINE = 1.2;

export const COLORS = ["#0f1115", "#2b2f36", "#f4f5f7", "#0a9dff", "#6f5cf0", "#17a673", "#f2a33a", "#ec5b56"];
export const GRADIENTS: Record<string, [string, string]> = {
  dusk: ["#29335c", "#db6c79"],
  mint: ["#0f4c5c", "#7bdcb5"],
  ember: ["#5c1a1b", "#ff9f5a"],
  slate: ["#1d2128", "#5b6675"],
  sky: ["#1368ce", "#a6e1fa"],
};
export const WALLPAPERS = ["tide", "violet", "valley", "sunrise", "ridge"];

interface Hills { sky: [string, string]; sun: string | null; layers: string[] }
const FOLDS: Record<string, [string, string[]]> = {
  tide: ["#0b4fae", ["#2f8cf0", "#86c9ff", "#1560c9", "#c8e8ff", "#0d57bd"]],
  violet: ["#1c1250", ["#5a3fe0", "#8d7bff", "#2d1c8a", "#4530c4", "#150d3f"]],
  sunrise: ["#e2580c", ["#ff9a2e", "#ffc561", "#f0700f", "#ffdd8f", "#d94c08"]],
};
const HILLS: Record<string, Hills> = {
  valley: { sky: ["#6e8595", "#d8d7b8"], sun: null, layers: ["#5d7568", "#47633f", "#5f8a35", "#37591f"] },
  ridge: { sky: ["#0f5a63", "#ffe3a3"], sun: "#fff0c2", layers: ["#4e9d8f", "#2c7d78", "#165a5e", "#0b3d45"] },
};

function paintFolds(context: Context, width: number, height: number, [base, colors]: [string, string[]]) {
  context.fillStyle = base;
  context.fillRect(0, 0, width, height);
  colors.forEach((color, index) => {
    const shift = index / colors.length;
    const gradient = context.createLinearGradient(width * shift, 0, width * (shift + 0.55), height);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, `${color}00`);
    context.fillStyle = gradient;
    context.beginPath();
    context.moveTo(width * (shift - 0.25), height);
    context.bezierCurveTo(width * (shift - 0.1), height * 0.35, width * (shift + 0.35), height * 0.75, width * (shift + 0.45), -height * 0.1);
    context.lineTo(width * 1.2, -height * 0.1);
    context.bezierCurveTo(width * (shift + 0.6), height * 0.5, width * (shift + 0.5), height * 0.8, width * (shift + 0.2), height * 1.1);
    context.fill();
  });
}

function paintHills(context: Context, width: number, height: number, { sky, sun, layers }: Hills) {
  const air = context.createLinearGradient(0, 0, 0, height * 0.7);
  air.addColorStop(0, sky[0]);
  air.addColorStop(1, sky[1]);
  context.fillStyle = air;
  context.fillRect(0, 0, width, height);
  if (sun) {
    context.fillStyle = sun;
    context.beginPath();
    context.arc(width * 0.68, height * 0.34, height * 0.07, 0, Math.PI * 2);
    context.fill();
  }
  layers.forEach((color, index) => {
    const base = height * (0.42 + index * 0.15);
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(0, height);
    for (let step = 0; step <= 60; step += 1) {
      const across = step / 60;
      const wave = Math.sin(across * (5 + index * 1.7) + index * 2.1) * 0.06 + Math.sin(across * (13 - index) + index) * 0.022;
      context.lineTo(width * across, base + height * wave);
    }
    context.lineTo(width, height);
    context.fill();
  });
}

export function paintBackground(context: Context, width: number, height: number, background: Background, image: ImageBitmap | null) {
  context.fillStyle = "#0f1115";
  context.fillRect(0, 0, width, height);
  if (background.kind === "color") {
    context.fillStyle = background.value;
    context.fillRect(0, 0, width, height);
  } else if (background.kind === "gradient") {
    const [from, to] = GRADIENTS[background.value] ?? GRADIENTS.dusk;
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, from);
    gradient.addColorStop(1, to);
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
  } else if (background.kind === "wallpaper") {
    if (HILLS[background.value]) paintHills(context, width, height, HILLS[background.value]);
    else paintFolds(context, width, height, FOLDS[background.value] ?? FOLDS.tide);
  } else if (image) {
    const scale = Math.max(width / image.width, height / image.height);
    context.drawImage(image, (width - image.width * scale) / 2, (height - image.height * scale) / 2, image.width * scale, image.height * scale);
  }
}

function addNoise(context: OffscreenCanvasRenderingContext2D, width: number, height: number, amount: number) {
  const tile = new OffscreenCanvas(192, 192);
  const grain = tile.getContext("2d")!;
  const pixels = grain.createImageData(192, 192);
  let seed = 7;
  for (let index = 0; index < pixels.data.length; index += 4) {
    seed = (seed * 16807) % 2147483647;
    const shade = seed % 256;
    pixels.data.set([shade, shade, shade, 255], index);
  }
  grain.putImageData(pixels, 0, 0);
  context.save();
  context.globalAlpha = (amount / 100) * 0.3;
  context.globalCompositeOperation = "overlay";
  context.fillStyle = context.createPattern(tile, "repeat")!;
  context.fillRect(0, 0, width, height);
  context.restore();
}

function paintPart(context: Context, { picture, width, height }: Footage, crop: Rect, target: Rect) {
  const from = { x: crop.x * width, y: crop.y * height, width: crop.width * width, height: crop.height * height };
  const scale = Math.min(target.width / from.width, target.height / from.height);
  const [across, down] = [from.width * scale, from.height * scale];
  const fills = Math.abs(across - target.width) < 2 && Math.abs(down - target.height) < 2;
  const to = fills ? target : { x: target.x + (target.width - across) / 2, y: target.y + (target.height - down) / 2, width: across, height: down };
  context.drawImage(picture, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height);
}

function paintTransition(context: Context, kind: TransitionKind, progress: number, target: Rect, before: () => void, after: () => void) {
  const { x, y, width, height } = target;
  const smooth = ease(progress);
  const cover = (color: string, amount: number) => {
    context.globalAlpha = Math.min(1, Math.max(0, amount));
    context.fillStyle = color;
    context.fillRect(x, y, width, height);
    context.globalAlpha = 1;
  };
  const about = (scale: number, alpha: number, paint: () => void) => {
    context.save();
    context.globalAlpha = alpha;
    context.translate((x + width / 2) * (1 - scale), (y + height / 2) * (1 - scale));
    context.scale(scale, scale);
    paint();
    context.restore();
  };
  if (kind === "black" || kind === "white") {
    (progress < 0.5 ? before : after)();
    cover(kind === "black" ? "#000" : "#fff", 1 - Math.abs(progress * 2 - 1));
  } else if (kind === "slide") {
    context.save();
    context.translate(-width * smooth, 0);
    before();
    context.translate(width, 0);
    after();
    context.restore();
  } else if (kind === "zoom") {
    about(1 + (1 - smooth) * 0.25, 1, after);
    about(1 + smooth * 0.6, 1 - smooth, before);
  } else if (kind === "blur") {
    context.save();
    context.filter = `blur(${(1 - Math.abs(progress * 2 - 1)) * width * 0.02}px)`;
    after();
    context.globalAlpha = 1 - smooth;
    before();
    context.restore();
  } else {
    after();
    context.save();
    context.globalAlpha = 1 - smooth;
    before();
    context.restore();
  }
}

interface Layout { box: Box; lines: { text: string; x: number; y: number }[]; size: number }

function setFont(context: Context, item: TextItem, size: number) {
  context.font = `${item.italic ? "italic " : ""}${item.bold ? 700 : 400} ${size}px "${item.font.replace(/"/g, "")}", "Segoe UI", sans-serif`;
  context.letterSpacing = `${(item.spacing / 100) * size}px`;
}

function layOut(context: Context, item: TextItem, width: number, height: number): Layout {
  const size = (item.size / 100) * height;
  setFont(context, item, size);
  const lines = item.text.split("\n");
  const widths = lines.map((line) => context.measureText(line).width);
  const widest = Math.max(size * 0.5, ...widths);
  const slack = { left: 0, center: 0.5, right: 1 }[item.align];
  const top = -((lines.length - 1) * size * LINE) / 2;
  return {
    size,
    box: { x: item.x * width, y: item.y * height, width: widest + size * 0.9, height: lines.length * size * LINE + size * 0.3, rotation: item.rotation },
    lines: lines.map((text, index) => ({ text, x: -widest / 2 + (widest - widths[index]) * slack, y: top + index * size * LINE })),
  };
}

function motionOf(kind: Entrance, elapsed: number) {
  const share = Math.min(1, Math.max(0, elapsed / ENTER_TIME));
  const smooth = 1 - (1 - share) ** 3;
  const still = { alpha: 1, scale: 1, x: 0, y: 0 };
  if (kind === "none" || kind === "type") return still;
  if (kind === "pop") return { ...still, alpha: Math.min(1, share * 3), scale: 1 + 2.7 * (share - 1) ** 3 + 1.7 * (share - 1) ** 2 };
  if (kind === "rise") return { ...still, alpha: smooth, y: (1 - smooth) * 0.07 };
  if (kind === "slide") return { ...still, alpha: smooth, x: (1 - smooth) * -0.12 };
  return { ...still, alpha: smooth };
}

function enterItem(context: Context, item: TextItem | PictureItem, time: number, width: number, height: number) {
  const enter = motionOf(item.enter, time - item.start);
  const leave = motionOf(item.leave, item.end - time);
  const scale = Math.max(0.001, enter.scale * leave.scale);
  context.globalAlpha = (item.opacity / 100) * enter.alpha * leave.alpha;
  context.translate((item.x + enter.x - leave.x) * width, (item.y + enter.y - leave.y) * height);
  context.rotate((item.rotation * Math.PI) / 180);
  context.scale(scale, scale);
}

function paintText(context: Context, item: TextItem, time: number, width: number, height: number) {
  const { box, lines, size } = layOut(context, item, width, height);
  const total = item.text.length;
  const typed = Math.min(item.enter === "type" ? Math.floor((time - item.start) / TYPE_TIME) + 1 : total, item.leave === "type" ? Math.floor((item.end - time) / TYPE_TIME) : total);
  enterItem(context, item, time, width, height);
  if (item.backdrop) {
    context.save();
    context.globalAlpha *= 0.8;
    context.fillStyle = item.backdropColor;
    context.beginPath();
    context.roundRect(-box.width / 2, -box.height / 2, box.width, box.height, size * 0.28);
    context.fill();
    context.restore();
  }
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  const each = (paint: (text: string, x: number, y: number) => void) => {
    let left = typed;
    for (const line of lines) {
      if (left > 0) paint(line.text.slice(0, left), line.x, line.y);
      left -= line.text.length + 1;
    }
  };
  const shade = (color: string, spread: number, drop: number) => {
    context.shadowColor = color;
    context.shadowBlur = spread;
    context.shadowOffsetY = drop;
  };
  context.fillStyle = item.color;
  if (item.glow > 0) {
    shade(item.color, (item.glow / 100) * size * 0.9, 0);
    each((text, x, y) => context.fillText(text, x, y));
    each((text, x, y) => context.fillText(text, x, y));
  }
  if (item.shadow > 0) {
    shade(`rgba(0,0,0,${0.35 + (item.shadow / 100) * 0.6})`, (item.shadow / 100) * size * 0.3, (item.shadow / 100) * size * 0.12);
    each((text, x, y) => context.fillText(text, x, y));
  }
  shade("transparent", 0, 0);
  if (item.outline > 0) {
    context.strokeStyle = item.outlineColor;
    context.lineWidth = (item.outline / 100) * size * 0.35;
    each((text, x, y) => context.strokeText(text, x, y));
  }
  each((text, x, y) => context.fillText(text, x, y));
}

export class Composer {
  image: ImageBitmap | null = null;
  pictures: ReadonlyMap<string, ImageBitmap> = new Map();
  private backdrop: OffscreenCanvas | null = null;
  private key = "";
  private layer: OffscreenCanvas | null = null;
  private ruler = new OffscreenCanvas(2, 2).getContext("2d")!;

  frame(project: Project, width: number, height: number, sourceWidth: number, sourceHeight: number): Rect {
    const margin = (project.padding / 100) * 0.25 * Math.min(width, height);
    const ratio = (sourceWidth * project.crop.width) / (sourceHeight * project.crop.height);
    const room = { width: width - margin * 2, height: height - margin * 2 };
    const frameWidth = Math.min(room.width, room.height * ratio);
    const frameHeight = frameWidth / ratio;
    return { x: (width - frameWidth) / 2, y: (height - frameHeight) / 2, width: frameWidth, height: frameHeight };
  }

  private prepare(project: Project, width: number, height: number, frame: Rect, radius: number) {
    const { background, blur, noise, shadow } = project;
    const key = JSON.stringify([background, blur, noise, shadow, width, height, frame, radius, this.image?.width]);
    if (this.backdrop && key === this.key) return this.backdrop;
    this.key = key;
    this.backdrop = new OffscreenCanvas(width, height);
    const context = this.backdrop.getContext("2d")!;
    const unit = Math.min(width, height);
    const spread = (blur / 100) * unit * 0.08;
    if (spread > 0) {
      const sharp = new OffscreenCanvas(width, height);
      paintBackground(sharp.getContext("2d")!, width, height, background, this.image);
      context.filter = `blur(${spread}px)`;
      context.drawImage(sharp, -spread * 2, -spread * 2, width + spread * 4, height + spread * 4);
      context.filter = "none";
    } else {
      paintBackground(context, width, height, background, this.image);
    }
    if (noise > 0) addNoise(context, width, height, noise);
    if (shadow > 0) {
      context.shadowColor = `rgba(0,0,0,${0.25 + (shadow / 100) * 0.5})`;
      context.shadowBlur = (shadow / 100) * unit * 0.1;
      context.shadowOffsetY = (shadow / 100) * unit * 0.025;
      context.fillStyle = "#000";
      context.beginPath();
      context.roundRect(frame.x, frame.y, frame.width, frame.height, radius);
      context.fill();
    }
    return this.backdrop;
  }

  boxOf(item: TextItem | PictureItem, width: number, height: number): Box {
    if ("text" in item) return layOut(this.ruler, item, width, height).box;
    const image = this.pictures.get(item.path);
    const across = (item.size / 100) * width;
    return { x: item.x * width, y: item.y * height, width: across, height: image ? (across * image.height) / image.width : across, rotation: item.rotation };
  }

  private stage(context: Context, project: Project, time: number, zoomTime: number, frame: Rect, scene: Scene) {
    const { width, height } = context.canvas;
    const unit = Math.min(width, height);
    const radius = (project.radius / 100) * unit * 0.08;
    const zoom = zoomAt(project, zoomTime);
    context.save();
    context.translate(zoom.x * width * (1 - zoom.scale), zoom.y * height * (1 - zoom.scale));
    context.scale(zoom.scale, zoom.scale);
    context.drawImage(this.prepare(project, width, height, frame, radius), 0, 0);
    context.save();
    context.beginPath();
    context.roundRect(frame.x, frame.y, frame.width, frame.height, radius);
    context.clip();
    context.fillStyle = "#000";
    context.fillRect(frame.x, frame.y, frame.width, frame.height);
    const { segment, inside } = locate(project, time);
    const length = segmentLength(segment);
    const paint = (footage: Footage | null) => () => { if (footage) paintPart(context, footage, project.crop, frame); };
    const transition = transitionAt(project, time);
    if (transition) paintTransition(context, transition.kind, transition.progress, frame, paint(scene.previous), paint(scene.current));
    else paint(scene.current)();
    const dark = 1 - Math.min(1, segment.pictureIn > 0 ? inside / segment.pictureIn : 1, segment.pictureOut > 0 ? (length - inside) / segment.pictureOut : 1);
    if (dark > 0) {
      context.globalAlpha = Math.min(1, dark);
      context.fillStyle = "#000";
      context.fillRect(frame.x, frame.y, frame.width, frame.height);
      context.globalAlpha = 1;
    }
    context.restore();
    if (project.border > 0) {
      const line = (project.border / 100) * unit * 0.025;
      context.strokeStyle = project.borderColor;
      context.lineWidth = line;
      context.beginPath();
      context.roundRect(frame.x - line / 2, frame.y - line / 2, frame.width + line, frame.height + line, radius && radius + line / 2);
      context.stroke();
    }
    context.restore();
  }

  draw(context: Context, project: Project, time: number, sourceWidth: number, sourceHeight: number, scene: Scene) {
    const { width, height } = context.canvas;
    const frame = this.frame(project, width, height, sourceWidth, sourceHeight);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.imageSmoothingQuality = "high";
    const shutter = (locate(project, time).segment.motionBlur / 100) / 30;
    const moves = shutter > 0 && Math.abs(zoomAt(project, time - shutter / 2).scale - zoomAt(project, time + shutter / 2).scale) > 0.002;
    if (moves) {
      if (!this.layer || this.layer.width !== width || this.layer.height !== height) this.layer = new OffscreenCanvas(width, height);
      const layer = this.layer.getContext("2d", { alpha: false })!;
      layer.imageSmoothingQuality = "high";
      for (let index = 0; index < ZOOM_SAMPLES; index += 1) {
        this.stage(layer, project, time, time + shutter * ((index + 0.5) / ZOOM_SAMPLES - 0.5), frame, scene);
        context.globalAlpha = 1 / (index + 1);
        context.drawImage(this.layer, 0, 0);
      }
      context.globalAlpha = 1;
    } else {
      this.stage(context, project, time, time, frame, scene);
    }
    const within = (item: { start: number; end: number }) => time >= item.start && time <= item.end;
    for (const item of project.pictures.filter(within)) {
      const image = this.pictures.get(item.path);
      if (!image) continue;
      const box = this.boxOf(item, width, height);
      context.save();
      enterItem(context, item, time, width, height);
      context.drawImage(image, -box.width / 2, -box.height / 2, box.width, box.height);
      context.restore();
    }
    for (const item of project.texts.filter(within)) {
      context.save();
      paintText(context, item, time, width, height);
      context.restore();
    }
  }
}
