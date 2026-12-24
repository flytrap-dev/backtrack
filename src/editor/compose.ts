import { zoomAt, type Background, type Project, type Rect } from "./project";

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type DrawFrame = (context: Context, source: Rect, target: Rect) => void;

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

export class Composer {
  image: ImageBitmap | null = null;
  private backdrop: OffscreenCanvas | null = null;
  private key = "";

  withImage(image: ImageBitmap | null) {
    this.image = image;
    return this;
  }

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

  draw(context: Context, project: Project, time: number, sourceWidth: number, sourceHeight: number, drawFrame: DrawFrame) {
    const { width, height } = context.canvas;
    const unit = Math.min(width, height);
    const frame = this.frame(project, width, height, sourceWidth, sourceHeight);
    const radius = (project.radius / 100) * unit * 0.08;
    const zoom = zoomAt(project, time);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.imageSmoothingQuality = "high";
    context.save();
    context.translate(zoom.x * width * (1 - zoom.scale), zoom.y * height * (1 - zoom.scale));
    context.scale(zoom.scale, zoom.scale);
    context.drawImage(this.prepare(project, width, height, frame, radius), 0, 0);
    context.save();
    context.beginPath();
    context.roundRect(frame.x, frame.y, frame.width, frame.height, radius);
    context.clip();
    const { crop } = project;
    drawFrame(context, { x: crop.x * sourceWidth, y: crop.y * sourceHeight, width: crop.width * sourceWidth, height: crop.height * sourceHeight }, frame);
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
    for (const item of project.texts) {
      if (time < item.start || time > item.end) continue;
      const fade = Math.min(1, (time - item.start) / 0.18, (item.end - time) / 0.18);
      const size = (item.size / 100) * height;
      const lines = item.text.split("\n");
      context.save();
      context.globalAlpha = Math.max(0, fade);
      context.font = `600 ${size}px "Geist Variable", "Segoe UI", sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      const widest = Math.max(...lines.map((line) => context.measureText(line).width));
      const x = item.x * width;
      const top = item.y * height - ((lines.length - 1) * size * 1.2) / 2;
      if (item.backdrop) {
        context.fillStyle = "rgba(12,13,16,0.78)";
        context.beginPath();
        context.roundRect(x - widest / 2 - size * 0.45, top - size * 0.85, widest + size * 0.9, lines.length * size * 1.2 + size * 0.5, size * 0.3);
        context.fill();
      }
      context.fillStyle = item.color;
      lines.forEach((line, index) => context.fillText(line, x, top + index * size * 1.2));
      context.restore();
    }
  }
}
