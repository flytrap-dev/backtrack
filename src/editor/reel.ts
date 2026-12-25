import { mediaUrl } from "../api";
import { joins, locate, segmentLength, transitionAt, type Project, type Segment } from "./project";

export interface Shot { element: HTMLVideoElement; segment: Segment; stamp: number }
interface Slot { element: HTMLVideoElement; path: string | null; segment: string; stamp: number; wanted: number }

const DRIFT = 0.012;
const CATCH_UP = 0.3;
const LOST = 0.18;
const SETTLE = 160;

export class Reel {
  private slots: [Slot, Slot];
  private live = 0;
  private settling = 0;
  private playing = false;
  onFrame: () => void = () => undefined;
  onSettled: () => void = () => undefined;

  constructor(private pathOf: (path: string) => string) {
    this.slots = [this.createSlot(), this.createSlot()];
  }

  get shown() { return this.slots[this.live]; }
  get spare() { return this.slots[1 - this.live]; }

  private createSlot(): Slot {
    const element = document.createElement("video");
    element.crossOrigin = "anonymous";
    element.preload = "auto";
    element.muted = true;
    element.disablePictureInPicture = true;
    const slot: Slot = { element, path: null, segment: "", stamp: -1, wanted: -1 };
    const presented: VideoFrameRequestCallback = (_, { mediaTime }) => {
      slot.stamp = mediaTime;
      if (!this.playing) this.onFrame();
      element.requestVideoFrameCallback(presented);
    };
    element.requestVideoFrameCallback(presented);
    element.addEventListener("loadeddata", () => { if (!this.playing) this.onFrame(); });
    element.addEventListener("seeked", () => {
      if (this.playing) return;
      const wanted = Math.min(slot.wanted, Math.max(0, element.duration - 0.01));
      if (Math.abs(element.currentTime - wanted) > 0.001) element.currentTime = wanted;
      else this.onFrame();
    });
    return slot;
  }

  private aim(slot: Slot, segment: Segment, source: number) {
    if (slot.path !== segment.path) {
      slot.path = segment.path;
      slot.stamp = -1;
      slot.element.src = mediaUrl(this.pathOf(segment.path));
    }
    slot.segment = segment.id;
    const { element } = slot;
    const last = Number.isFinite(element.duration) ? Math.max(0, element.duration - 0.01) : source;
    slot.wanted = Math.min(source, last);
    if (Math.abs(element.currentTime - slot.wanted) < 0.001) return;
    if (!element.seeking || this.playing) element.currentTime = slot.wanted;
  }

  private rest(slot: Slot) {
    if (!slot.element.paused) slot.element.pause();
  }

  private bring(project: Project, index: number, source: number) {
    const segment = project.segments[index];
    if (this.shown.segment === segment.id && this.shown.path === segment.path) return;
    if (this.spare.segment === segment.id && this.spare.path === segment.path) {
      this.rest(this.shown);
      this.live = 1 - this.live;
      return;
    }
    if (this.shown.path === segment.path && Math.abs(this.shown.element.currentTime - source) < 0.12 && segment.transition === "none") {
      this.shown.segment = segment.id;
      return;
    }
    this.rest(this.shown);
    if (this.playing) this.live = 1 - this.live;
    this.aim(this.shown, segment, source);
  }

  seek(project: Project, time: number) {
    this.playing = false;
    this.slots.forEach((slot) => this.rest(slot));
    const { index, segment, source } = locate(project, time);
    this.bring(project, index, source);
    this.aim(this.shown, segment, source);
    const transition = transitionAt(project, time);
    window.clearTimeout(this.settling);
    if (transition) this.aim(this.spare, transition.previous, lastFrame(transition.previous));
    else if (segment.motionBlur > 0 && !segment.freeze) {
      this.settling = window.setTimeout(() => {
        const before = this.shown.stamp - 1 / 60;
        if (this.playing || this.shown.element.seeking || before < 0) return;
        this.aim(this.spare, { ...segment, id: "before" }, before);
        this.onSettled();
      }, SETTLE);
    }
  }

  follow(project: Project, time: number) {
    this.playing = true;
    const { index, segment, source, inside } = locate(project, time);
    this.bring(project, index, source);
    const { element } = this.shown;
    if (segment.freeze) {
      this.rest(this.shown);
      if (Math.abs(element.currentTime - segment.start) > 0.01 && !element.seeking) this.aim(this.shown, segment, segment.start);
    } else {
      const drift = element.currentTime - source;
      const base = Math.min(16, segment.speed);
      if (!element.seeking) {
        if (Math.abs(drift) > LOST * Math.max(1, segment.speed)) this.aim(this.shown, segment, source + 0.03 * segment.speed);
        const rate = Math.abs(drift) > DRIFT ? base * (1 - Math.max(-CATCH_UP, Math.min(CATCH_UP, (drift / segment.speed) * 4))) : base;
        if (Math.abs(element.playbackRate - rate) > 0.001) element.playbackRate = Math.min(16, Math.max(0.0625, rate));
      }
      if (element.paused && !element.ended) void element.play().catch(() => undefined);
    }
    const next = project.segments[index + 1];
    const crossing = inside < segment.transitionLength && segment.transition !== "none";
    const near = segmentLength(segment) - inside < 4;
    if (!next || crossing || !near || this.spare.segment === next.id) return;
    if (joins(segment, next) && next.transition === "none") return;
    this.rest(this.spare);
    this.aim(this.spare, next, next.start);
  }

  shot(segment: Segment): Shot | null {
    const slot = this.slots.find((other) => other.segment === segment.id && other.path === segment.path);
    if (!slot || slot.element.readyState < 2) return null;
    return { element: slot.element, segment, stamp: slot.stamp < 0 ? slot.element.currentTime : slot.stamp };
  }

  before(segment: Segment): Shot | null {
    const { element, segment: held, stamp } = this.spare;
    return held === "before" && !element.seeking && element.readyState >= 2 && stamp >= 0 ? { element, segment, stamp } : null;
  }

  release() {
    this.slots.forEach(({ element }) => {
      element.pause();
      element.removeAttribute("src");
      element.load();
    });
  }

  dispose() {
    window.clearTimeout(this.settling);
    this.onFrame = () => undefined;
    this.release();
  }
}

export const lastFrame = (segment: Segment) => (segment.freeze ? segment.start : Math.max(segment.start, segment.end - 0.03));
