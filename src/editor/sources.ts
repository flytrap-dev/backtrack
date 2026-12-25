import { ALL_FORMATS, AudioBufferSink, CanvasSink, Input, UrlSource, type InputAudioTrack, type InputVideoTrack } from "mediabunny";
import { mediaUrl } from "../api";
import { isEffect, makeEffect } from "./effects";

export interface Part { timestamp: number; buffer: AudioBuffer }
export interface Audible { length: number; buffers: (start: number, end: number) => AsyncGenerator<Part> }
export interface Source { length: number; video: InputVideoTrack | null; audio: InputAudioTrack | null; input: Input }

export const VIDEOS = ["mp4", "webm", "mov", "m4v"];
export const SOUNDS = ["mp3", "wav", "m4a", "aac", "ogg", "flac"];
export const IMAGES = ["png", "jpg", "jpeg", "webp"];
export const extensionOf = (path: string) => path.slice(path.lastIndexOf(".") + 1).toLowerCase();
export const nameOf = (path: string) => path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1).replace(/\.[^.]+$/, "");

const PEAKS_PER_SECOND = 25;
const LONGEST_WAVE = 20 * 60;
const THUMBS = 36;

export class Shelf {
  private sources = new Map<string, Promise<Source>>();
  private sounds = new Map<string, Promise<Audible | null>>();
  private waves = new Map<string, Promise<Float32Array | null>>();
  private strips = new Map<string, Promise<HTMLCanvasElement[]>>();
  private images = new Map<string, Promise<ImageBitmap>>();
  readonly pictures = new Map<string, ImageBitmap>();
  private closed = false;

  constructor(private main: string) {}

  pathOf = (path: string) => path || this.main;

  open(path: string): Promise<Source> {
    return this.keep(this.sources, path, async () => {
      const input = new Input({ source: new UrlSource(mediaUrl(this.pathOf(path))), formats: ALL_FORMATS });
      const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
      return { input, video, audio, length: await input.computeDuration() };
    });
  }

  audible(path: string): Promise<Audible | null> {
    return this.keep(this.sounds, path, async () => {
      if (isEffect(path)) {
        const buffer = makeEffect(path);
        return { length: buffer.duration, buffers: async function* () { yield { timestamp: 0, buffer }; } };
      }
      const { audio, length } = await this.open(path);
      if (!audio || !(await audio.canDecode())) return null;
      return { length, buffers: (start, end) => new AudioBufferSink(audio).buffers(start, end) };
    });
  }

  wave(path: string): Promise<Float32Array | null> {
    return this.keep(this.waves, path, async () => {
      const sound = await this.audible(path);
      if (!sound || sound.length > LONGEST_WAVE) return null;
      const peaks = new Float32Array(Math.ceil(sound.length * PEAKS_PER_SECOND) + 1);
      for await (const { timestamp, buffer } of sound.buffers(0, sound.length)) {
        if (this.closed) return null;
        const data = buffer.getChannelData(0);
        for (let index = 0; index < data.length; index += 8) {
          const slot = Math.floor((timestamp + index / buffer.sampleRate) * PEAKS_PER_SECOND);
          if (slot >= 0 && slot < peaks.length) peaks[slot] = Math.max(peaks[slot], Math.abs(data[index]));
        }
      }
      return peaks;
    });
  }

  strip(path: string): Promise<HTMLCanvasElement[]> {
    return this.keep(this.strips, path, async () => {
      const { video, length } = await this.open(path);
      if (!video) return [];
      const times = Array.from({ length: THUMBS }, (_, index) => ((index + 0.5) / THUMBS) * length);
      const frames: HTMLCanvasElement[] = [];
      for await (const frame of new CanvasSink(video, { width: 96, height: 54, fit: "cover" }).canvasesAtTimestamps(times)) {
        if (this.closed) return [];
        const copy = document.createElement("canvas");
        copy.width = 96;
        copy.height = 54;
        if (frame) copy.getContext("2d")!.drawImage(frame.canvas, 0, 0);
        frames.push(copy);
      }
      return frames;
    });
  }

  image(path: string): Promise<ImageBitmap> {
    return this.keep(this.images, path, async () => {
      const response = await fetch(mediaUrl(path));
      if (!response.ok) throw new Error(`${nameOf(path)} could not be opened`);
      const image = await createImageBitmap(await response.blob());
      this.pictures.set(path, image);
      return image;
    });
  }

  dispose() {
    this.closed = true;
    for (const source of this.sources.values()) void source.then(({ input }) => input.dispose(), () => undefined);
  }

  private keep<T>(shelf: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
    const held = shelf.get(key);
    if (held) return held;
    const made = make();
    shelf.set(key, made);
    made.catch(() => shelf.delete(key));
    return made;
  }
}

export const wavePeak = (peaks: Float32Array, from: number, to: number) => {
  let peak = 0;
  for (let slot = Math.floor(from * PEAKS_PER_SECOND); slot <= to * PEAKS_PER_SECOND && slot < peaks.length; slot += 1) peak = Math.max(peak, peaks[Math.max(0, slot)]);
  return peak;
};
