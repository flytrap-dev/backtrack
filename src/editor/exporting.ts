import { ALL_FORMATS, AudioBufferSink, AudioBufferSource, CanvasSource, Input, Mp4OutputFormat, Output, StreamTarget, UrlSource, VideoSampleSink, type InputAudioTrack, type StreamTargetChunk } from "mediabunny";
import { api, mediaUrl } from "../api";
import { Composer } from "./compose";
import { locate, outputSize, projectLength, segmentLength, type Project } from "./project";

export interface ExportOptions { height: number; fps: number; megabits: number; target: string | null }

const AUDIO_RATE = 48_000;
const CHUNK = 4 * 1024 * 1024;

function resample(into: Float32Array[], from: AudioBuffer, startFrame: number, speed: number, gain: number) {
  const step = (from.sampleRate / AUDIO_RATE) * speed;
  const count = Math.floor(from.length / step);
  const first = Math.max(0, -startFrame);
  into.forEach((channel, index) => {
    const data = from.getChannelData(Math.min(index, from.numberOfChannels - 1));
    for (let frame = first; frame < count && startFrame + frame < channel.length; frame += 1) {
      const position = frame * step;
      const whole = Math.floor(position);
      const next = data[Math.min(whole + 1, data.length - 1)];
      channel[startFrame + frame] = (data[whole] + (next - data[whole]) * (position - whole)) * gain;
    }
  });
}

async function writeAudio(track: InputAudioTrack, project: Project, output: AudioBufferSource, signal: AbortSignal) {
  const sink = new AudioBufferSink(track);
  const window = 1;
  for (const segment of project.segments) {
    const length = segmentLength(segment);
    for (let begin = 0; begin < length - 0.0005; begin += window) {
      signal.throwIfAborted();
      const duration = Math.min(window, length - begin);
      const frames = Math.max(1, Math.round(duration * AUDIO_RATE));
      const block = new AudioBuffer({ length: frames, numberOfChannels: 2, sampleRate: AUDIO_RATE });
      const channels = [block.getChannelData(0), block.getChannelData(1)];
      const sourceStart = segment.start + begin * segment.speed;
      for await (const part of sink.buffers(sourceStart, sourceStart + duration * segment.speed)) {
        const offset = Math.round(((part.timestamp - sourceStart) / segment.speed) * AUDIO_RATE);
        resample(channels, part.buffer, offset, segment.speed, project.volume / 100);
      }
      await output.add(block);
    }
  }
}

export async function exportVideo(path: string, name: string, project: Project, composer: Composer, options: ExportOptions, signal: AbortSignal, onProgress: (share: number) => void): Promise<string> {
  const input = new Input({ source: new UrlSource(mediaUrl(path)), formats: ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error("This file has no video");
  const audio = await input.getPrimaryAudioTrack();
  const [sourceWidth, sourceHeight] = [video.displayWidth, video.displayHeight];
  const [width, height] = outputSize(project, sourceWidth, sourceHeight, options.height);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false })!;
  await api.beginExport(name, "mp4", options.target);
  const target = new StreamTarget(new WritableStream<StreamTargetChunk>({ write: (chunk) => api.writeExport(chunk.data, chunk.position) }), { chunked: true, chunkSize: CHUNK });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  const pictures = new CanvasSource(canvas, { codec: "avc", bitrate: options.megabits * 1e6, keyFrameInterval: 2, hardwareAcceleration: "prefer-hardware" });
  output.addVideoTrack(pictures, { frameRate: options.fps });
  const sound = audio && project.volume > 0 ? new AudioBufferSource({ codec: "aac", bitrate: 192_000 }) : null;
  if (sound) output.addAudioTrack(sound);
  try {
    await output.start();
    const total = Math.max(1, Math.round(projectLength(project) * options.fps));
    const first = await video.getFirstTimestamp();
    const times = Array.from({ length: total }, (_, index) => Math.max(first, locate(project, index / options.fps).source));
    const drawVideo = async () => {
      let index = 0;
      for await (const sample of new VideoSampleSink(video).samplesAtTimestamps(times)) {
        signal.throwIfAborted();
        const time = index / options.fps;
        composer.draw(context, project, time, sourceWidth, sourceHeight, (surface, from, to) => sample?.draw(surface, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height));
        sample?.close();
        await pictures.add(time, 1 / options.fps);
        index += 1;
        if (index % 6 === 0) onProgress(index / total);
      }
      pictures.close();
    };
    const drawSound = async () => {
      if (!sound || !audio) return;
      await writeAudio(audio, project, sound, signal);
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
    input.dispose();
  }
}

export async function renderStill(project: Project, composer: Composer, source: CanvasImageSource, sourceWidth: number, sourceHeight: number, time: number, height: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(...outputSize(project, sourceWidth, sourceHeight, height));
  composer.draw(canvas.getContext("2d")!, project, time, sourceWidth, sourceHeight, (surface, from, to) => surface.drawImage(source, from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height));
  return canvas.convertToBlob({ type: "image/png" });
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
