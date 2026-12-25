import { Mixer, RATE } from "./mixer";
import { projectLength, type Project } from "./project";
import type { Shelf } from "./sources";

const BLOCK = Math.round(RATE * 0.1);
const AHEAD = 0.45;
const LEAD = 0.05;
const pause = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

export class Player {
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private run = 0;
  private anchor: { at: number; time: number } | null = null;
  private resting = 0;
  private length = 0;

  constructor(private shelf: Shelf) {}

  get time() {
    if (!this.anchor || !this.context) return this.resting;
    const elapsed = this.context.currentTime - this.anchor.at - (this.context.outputLatency || 0);
    return Math.min(this.length, this.anchor.time + Math.max(0, elapsed));
  }

  async start(project: Project, time: number) {
    this.stop(time);
    const run = this.run;
    this.context ??= new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const context = this.context;
    this.length = projectLength(project);
    const mixer = new Mixer(project, this.shelf, time);
    const output = new GainNode(context);
    output.connect(context.destination);
    this.output = output;
    const [first] = await Promise.all([mixer.next(BLOCK), context.resume()]);
    if (run !== this.run) return mixer.stop();
    const origin = context.currentTime + LEAD;
    this.anchor = { at: origin, time };
    let block = first;
    let written = 0;
    while (run === this.run && block) {
      const when = origin + written / RATE;
      if (when > context.currentTime) {
        const node = new AudioBufferSourceNode(context, { buffer: block });
        node.connect(output);
        node.start(when);
      }
      written += block.length;
      while (run === this.run && origin + written / RATE - context.currentTime > AHEAD) await pause(40);
      if (run === this.run) block = await mixer.next(BLOCK);
    }
    mixer.stop();
  }

  stop(time = this.time) {
    this.run += 1;
    this.resting = time;
    this.anchor = null;
    const output = this.output;
    this.output = null;
    if (!output || !this.context) return;
    output.gain.setTargetAtTime(0, this.context.currentTime, 0.006);
    window.setTimeout(() => output.disconnect(), 60);
  }

  dispose() {
    this.stop();
    void this.context?.close();
    this.context = null;
  }
}
