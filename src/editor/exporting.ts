import { AudioBufferSource, CanvasSource, Mp4OutputFormat, Output, StreamTarget, VideoSampleSink, type StreamTargetChunk } from "mediabunny";
import { api } from "../api";
import { type Picture } from "./develop";
import { Mixer, RATE } from "./mixer";
import { locate, outputSize, projectLength, segmentLength, transitionAt, type Project, type Segment } from "./project";
import { lastFrame } from "./reel";
import { nameOf, type Shelf } from "./sources";
import { Studio, type Taken } from "./studio";

export interface ExportOptions { height: number; fps: number; megabits: number; target: string | null }
export interface Size { width: number; height: number }

const CHUNK = 4 * 1024 * 1024;

interface Frame { picture: Picture; width: number; height: number; stamp: number; close: () => void }

async function* framesOf(shelf: Shelf, segment: Segment, times: number[]): AsyncGenerator<Frame | null> {
  const { video } = await shelf.open(segment.path).catch(() => { throw new Error(`${nameOf(shelf.pathOf(segment.path))} is missing`); });
  if (!video) throw new Error(`${nameOf(shelf.pathOf(segment.path))} has no picture`);
  const first = await video.getFirstTimestamp();
  let held = null as Frame | null;
  try {
    for await (const sample of new VideoSampleSink(video).samplesAtTimestamps(times.map((time) => Math.max(first, time)))) {
      if (sample) {
        const { displayWidth: width, displayHeight: height, timestamp: stamp } = sample;
        if (held?.stamp !== stamp) {
          held?.close();
          if (video.rotation === 0) {
            const picture = sample.toVideoFrame();
            held = { picture, width, height, stamp, close: () => picture.close() };
          } else {
            const picture = new OffscreenCanvas(width, height);
            sample.draw(picture.getContext("2d")!, 0, 0, width, height);
            held = { picture, width, height, stamp, close: () => undefined };
          }
        }
        sample.close();
      }
      yield held;
    }
  } finally {
    held?.close();
  }
}

async function takeLast(shelf: Shelf, segment: Segment): Promise<Taken | null> {
  for await (const frame of framesOf(shelf, segment, [lastFrame(segment)])) {
    if (!frame) return null;
    const picture = new OffscreenCanvas(frame.width, frame.height);
    picture.getContext("2d")!.drawImage(frame.picture, 0, 0, frame.width, frame.height);
    return { picture, width: frame.width, height: frame.height, stamp: frame.stamp, segment };
  }
  return null;
}

async function preparePictures(studio: Studio, shelf: Shelf, project: Project) {
  await Promise.all(project.pictures.map((item) => shelf.image(item.path)));
  studio.composer.pictures = shelf.pictures;
}

export async function exportVideo(name: string, project: Project, shelf: Shelf, backdrop: ImageBitmap | null, main: Size, options: ExportOptions, signal: AbortSignal, onProgress: (share: number) => void): Promise<string> {
  const studio = new Studio();
  studio.composer.image = backdrop;
  await preparePictures(studio, shelf, project);
  const [width, height] = outputSize(project, main.width, main.height, options.height);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false })!;
  await api.beginExport(name, "mp4", options.target);
  const target = new StreamTarget(new WritableStream<StreamTargetChunk>({ write: (chunk) => api.writeExport(chunk.data, chunk.position) }), { chunked: true, chunkSize: CHUNK });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  const pictures = new CanvasSource(canvas, { codec: "avc", bitrate: options.megabits * 1e6, keyFrameInterval: 2, hardwareAcceleration: "prefer-hardware" });
  output.addVideoTrack(pictures, { frameRate: options.fps });
  const sound = Mixer.isSilent(project) ? null : new AudioBufferSource({ codec: "aac", bitrate: 192_000 });
  if (sound) output.addAudioTrack(sound);
  const mixer = new Mixer(project, shelf);
  try {
    await output.start();
    const total = Math.max(1, Math.round(projectLength(project) * options.fps));
    const places = Array.from({ length: total }, (_, index) => locate(project, index / options.fps));
    const drawVideo = async () => {
      let index = 0;
      while (index < total) {
        const { segment, index: part } = places[index];
        const mine = places.slice(index).filter((place) => place.index === part);
        const previous = segment.transition !== "none" && part > 0 ? await takeLast(shelf, project.segments[part - 1]) : null;
        for await (const frame of framesOf(shelf, segment, mine.map((place) => place.source))) {
          signal.throwIfAborted();
          const time = index / options.fps;
          const taken = frame && { ...frame, segment };
          const crossing = previous && transitionAt(project, time);
          studio.composer.draw(context, project, time, main.width, main.height, {
            current: taken && studio.develop(taken, project, 0, Infinity, time),
            previous: crossing ? studio.develop(previous, project, 1, Infinity, time) : null,
          });
          await pictures.add(time, 1 / options.fps);
          index += 1;
          if (index % 6 === 0) onProgress(index / total);
        }
      }
      pictures.close();
    };
    const drawSound = async () => {
      if (!sound) return;
      for (let block = await mixer.next(RATE); block; block = await mixer.next(RATE)) {
        signal.throwIfAborted();
        await sound.add(block);
      }
      sound.close();
    };
    await Promise.all([drawVideo(), drawSound()]);
    await output.finalize();
    onProgress(1);
    return await api.finishExport();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    await api.cancelExport();
    throw error;
  } finally {
    mixer.stop();
    studio.dispose();
  }
}

export async function renderStill(project: Project, shelf: Shelf, backdrop: ImageBitmap | null, image: HTMLImageElement | null, main: Size, time: number, height: number): Promise<Blob> {
  const studio = new Studio();
  studio.composer.image = backdrop;
  try {
    await preparePictures(studio, shelf, project);
    const canvas = new OffscreenCanvas(...outputSize(project, main.width, main.height, height));
    const { segment, source, inside } = locate(project, Math.min(time, projectLength(project) - 0.001));
    const draw = (taken: Taken | null, previous: Taken | null) => studio.composer.draw(canvas.getContext("2d")!, project, time, main.width, main.height, {
      current: taken && studio.develop(taken, project, 0, Infinity, time),
      previous: previous && studio.develop(previous, project, 1, Infinity, time),
    });
    if (image) {
      draw({ picture: image, ...main, stamp: 0, segment }, null);
      return await canvas.convertToBlob({ type: "image/png" });
    }
    const crossing = transitionAt(project, time);
    const previous = crossing ? await takeLast(shelf, crossing.previous) : null;
    const blurs = segment.motionBlur > 0 && !segment.freeze && inside < segmentLength(segment);
    const times = blurs && source > 1 / 60 ? [source - 1 / 60, source] : [source];
    let count = 0;
    for await (const frame of framesOf(shelf, segment, times)) {
      count += 1;
      if (!frame) continue;
      if (count < times.length) studio.prime({ ...frame, segment });
      else draw({ ...frame, segment }, previous);
    }
    return await canvas.convertToBlob({ type: "image/png" });
  } finally {
    studio.dispose();
  }
}

export async function saveStill(blob: Blob, name: string, target: string | null): Promise<string> {
  await api.beginExport(name, "png", target);
  try {
    const data = new Uint8Array(await blob.arrayBuffer());
    for (let position = 0; position < data.length; position += CHUNK) await api.writeExport(data.slice(position, position + CHUNK), position);
    return await api.finishExport();
  } catch (error) {
    await api.cancelExport();
    throw error;
  }
}
