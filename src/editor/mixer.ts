import { joins, projectLength, segmentLength, type Project } from "./project";
import type { Audible, Part, Shelf } from "./sources";

export const RATE = 48_000;
const CLICK_GUARD = 0.004;
type Pair = [Float32Array, Float32Array];

class Voice {
  private parts: AsyncGenerator<Part> | null = null;
  private part: Part | null = null;
  private finished = false;
  private readonly from: number;
  private readonly to: number;

  constructor(private path: string, start: number, end: number, private source: number, private speed: number, private gain: number, private fadeIn: number, private fadeOut: number) {
    this.from = Math.round(start * RATE);
    this.to = Math.round(end * RATE);
  }

  async add(into: Pair, position: number, shelf: Shelf) {
    const count = into[0].length;
    const stop = Math.min(this.to, position + count);
    let frame = Math.max(this.from, position);
    if (frame >= stop || this.finished || this.gain === 0) return;
    const step = this.speed / RATE;
    const at = (index: number) => this.source + (index - this.from) * step;
    if (!this.parts) {
      const sound: Audible | null = await shelf.audible(this.path).catch(() => null);
      if (!sound) { this.finished = true; return; }
      this.parts = sound.buffers(Math.max(0, at(frame)), Math.min(sound.length, at(this.to)) + 0.05);
      await this.advance();
    }
    while (frame < stop && this.part) {
      const { timestamp, buffer } = this.part;
      const offset = at(frame) - timestamp;
      if (offset >= buffer.duration) { await this.advance(); continue; }
      if (offset < 0) { frame += Math.max(1, Math.ceil(-offset / step)); continue; }
      const run = Math.min(stop - frame, Math.max(1, Math.ceil((buffer.duration - offset) / step)));
      into.forEach((channel, index) => this.copy(channel, buffer.getChannelData(Math.min(index, buffer.numberOfChannels - 1)), frame - position, frame, run, offset * buffer.sampleRate, step * buffer.sampleRate));
      frame += run;
    }
  }

  stop() {
    void this.parts?.return(undefined);
    this.finished = true;
  }

  private async advance() {
    const next = await this.parts!.next();
    this.part = next.done ? null : next.value;
    if (next.done) this.finished = true;
  }

  private copy(channel: Float32Array, data: Float32Array, target: number, frame: number, run: number, first: number, step: number) {
    const [rise, drop] = [this.fadeIn * RATE, this.fadeOut * RATE];
    for (let index = 0; index < run; index += 1) {
      const place = first + index * step;
      const whole = Math.min(data.length - 1, Math.floor(place));
      const next = data[Math.min(whole + 1, data.length - 1)];
      let gain = this.gain;
      const [since, left] = [frame + index - this.from, this.to - frame - index];
      if (since < rise) gain *= since / rise;
      if (left < drop) gain *= left / drop;
      channel[target + index] += (data[whole] + (next - data[whole]) * (place - whole)) * gain;
    }
  }
}

class Shelving {
  private b = [1, 0, 0];
  private a = [0, 0];
  private past = [[0, 0, 0, 0], [0, 0, 0, 0]];

  constructor(high: boolean, frequency: number, decibels: number) {
    const amount = 10 ** (decibels / 40);
    const angle = (2 * Math.PI * frequency) / RATE;
    const cosine = Math.cos(angle) * (high ? -1 : 1);
    const bend = 2 * Math.sqrt(amount) * (Math.sin(angle) / Math.SQRT2);
    const base = amount + 1 + (amount - 1) * cosine + bend;
    const sign = high ? -1 : 1;
    this.b = [(amount * (amount + 1 - (amount - 1) * cosine + bend)) / base, (sign * 2 * amount * (amount - 1 - (amount + 1) * cosine)) / base, (amount * (amount + 1 - (amount - 1) * cosine - bend)) / base];
    this.a = [(sign * -2 * (amount - 1 + (amount + 1) * cosine)) / base, (amount + 1 + (amount - 1) * cosine - bend) / base];
  }

  run(pair: Pair) {
    pair.forEach((data, channel) => {
      let [x1, x2, y1, y2] = this.past[channel];
      for (let index = 0; index < data.length; index += 1) {
        const x = data[index];
        const y = this.b[0] * x + this.b[1] * x1 + this.b[2] * x2 - this.a[0] * y1 - this.a[1] * y2;
        [x2, x1, y2, y1] = [x1, x, y1, y];
        data[index] = y;
      }
      this.past[channel] = [x1, x2, y1, y2];
    });
  }
}

class Leveler {
  private envelope = 0;
  private attack = Math.exp(-1 / (0.005 * RATE));
  private release = Math.exp(-1 / (0.18 * RATE));

  run([left, right]: Pair) {
    for (let index = 0; index < left.length; index += 1) {
      const level = Math.max(Math.abs(left[index]), Math.abs(right[index]));
      const speed = level > this.envelope ? this.attack : this.release;
      this.envelope = level + (this.envelope - level) * speed;
      const over = 20 * Math.log10(Math.max(this.envelope, 1e-5)) + 26;
      const gain = 10 ** ((9 - Math.max(0, over) * 0.67) / 20);
      left[index] *= gain;
      right[index] *= gain;
    }
  }
}

const CEILING = 0.94;
function limit(pair: Pair) {
  for (const data of pair) {
    for (let index = 0; index < data.length; index += 1) {
      const level = Math.abs(data[index]);
      if (level > CEILING) data[index] = Math.sign(data[index]) * (CEILING + (1 - CEILING) * Math.tanh((level - CEILING) / (1 - CEILING)));
    }
  }
}

export class Mixer {
  private voices: Voice[] = [];
  private chain: { run: (pair: Pair) => void }[] = [];
  private position: number;
  readonly end: number;

  constructor(private project: Project, private shelf: Shelf, start = 0) {
    this.position = Math.round(start * RATE);
    this.end = Math.round(projectLength(project) * RATE);
    let offset = 0;
    project.segments.forEach((segment, index) => {
      const length = segmentLength(segment);
      const guard = (neighbour: number, before: boolean) => (before ? joins(project.segments[neighbour], segment) : joins(segment, project.segments[neighbour])) ? 0 : CLICK_GUARD;
      if (!segment.freeze) this.voices.push(new Voice(segment.path, offset, offset + length, segment.start, segment.speed, segment.volume / 100, segment.soundIn || guard(index - 1, true), segment.soundOut || guard(index + 1, false)));
      offset += length;
    });
    for (const sound of project.sounds) this.voices.push(new Voice(sound.path, sound.start, sound.end, sound.offset, 1, sound.volume / 100, sound.soundIn || CLICK_GUARD, sound.soundOut || CLICK_GUARD));
    if (project.bass) this.chain.push(new Shelving(false, 160, project.bass));
    if (project.treble) this.chain.push(new Shelving(true, 5000, project.treble));
    if (project.even) this.chain.push(new Leveler());
  }

  static isSilent = (project: Project) => project.volume === 0 || (project.sounds.every((sound) => sound.volume === 0) && project.segments.every((segment) => segment.volume === 0 || segment.freeze > 0));

  async next(frames: number): Promise<AudioBuffer | null> {
    const count = Math.min(frames, this.end - this.position);
    if (count <= 0) return null;
    const pair: Pair = [new Float32Array(count), new Float32Array(count)];
    for (const voice of this.voices) await voice.add(pair, this.position, this.shelf);
    for (const effect of this.chain) effect.run(pair);
    const master = this.project.volume / 100;
    if (master !== 1) pair.forEach((data) => data.forEach((value, index) => { data[index] = value * master; }));
    limit(pair);
    const buffer = new AudioBuffer({ length: count, numberOfChannels: 2, sampleRate: RATE });
    pair.forEach((data, channel) => buffer.copyToChannel(data as Float32Array<ArrayBuffer>, channel));
    this.position += count;
    return buffer;
  }

  stop() {
    this.voices.forEach((voice) => voice.stop());
  }
}
