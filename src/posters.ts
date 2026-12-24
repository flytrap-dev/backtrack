import { mediaUrl, type Item } from "./api";

export interface Poster {
  url: string;
  length: number;
}

const WIDTH = 480;
const PATIENCE = 8000;
const ready = new Map<string, Poster>();
const wanted: { item: Item; done: (poster: Poster | null) => void }[] = [];
let working = false;

const keyOf = (item: Item) => `${item.path}|${item.bytes}|${item.created}`;

function capture(item: Item): Promise<Poster | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const finish = (poster: Poster | null) => {
      window.clearTimeout(timer);
      video.onloadedmetadata = video.onseeked = video.onerror = null;
      video.removeAttribute("src");
      video.load();
      resolve(poster);
    };
    const timer = window.setTimeout(() => finish(null), PATIENCE);
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.preload = "metadata";
    video.onerror = () => finish(null);
    video.onloadedmetadata = () => { video.currentTime = Math.min(0.1, video.duration / 2); };
    video.onseeked = () => {
      const canvas = document.createElement("canvas");
      canvas.width = WIDTH;
      canvas.height = Math.max(1, Math.round((WIDTH * video.videoHeight) / Math.max(1, video.videoWidth)));
      canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => finish(blob && { url: URL.createObjectURL(blob), length: video.duration }), "image/jpeg", 0.82);
    };
    video.src = mediaUrl(item.path);
  });
}

async function work() {
  if (working) return;
  working = true;
  for (let next = wanted.shift(); next; next = wanted.shift()) {
    const key = keyOf(next.item);
    const poster = ready.get(key) ?? (await capture(next.item));
    if (poster) ready.set(key, poster);
    next.done(poster);
  }
  working = false;
}

export function readyPoster(item: Item) {
  return ready.get(keyOf(item)) ?? null;
}

export function requestPoster(item: Item, done: (poster: Poster | null) => void) {
  const request = { item, done };
  wanted.push(request);
  void work();
  return () => {
    const index = wanted.indexOf(request);
    if (index >= 0) wanted.splice(index, 1);
  };
}
