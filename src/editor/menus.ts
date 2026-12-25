import { ArrowLeft, ArrowRight, AudioLines, ClipboardPaste, Copy, CopyPlus, Film, Gauge, ImagePlus, Music, Palette, Save, ScanSearch, Scissors, Snowflake, Sparkles, SquareSplitHorizontal, Trash2, Type, Volume1, Volume2, VolumeX, Wind } from "lucide-react";
import type { MenuList } from "./ContextMenu";
import { EFFECT_LIST } from "./effects";
import { ENTRANCES, PRESETS, SPEEDS, TRANSITIONS } from "./looks";
import { editItem, editSegment, findItem, moveSegment, projectLength, segmentLength, trimToPlayhead, type AnyItem, type Entrance, type PictureItem, type Project, type Segment, type Selection, type SoundItem, type TextItem } from "./project";
import type { Change } from "./Timeline";

export interface Commands {
  change: Change;
  splitAt: (selection: Selection, time: number) => void;
  freeze: (time: number) => void;
  remove: (selection: Selection) => void;
  copy: (selection: Selection) => void;
  cut: (selection: Selection) => void;
  paste: (time: number) => void;
  duplicate: (selection: Selection) => void;
  canPaste: boolean;
  saveClip: (segment: Segment) => void;
  extractSound: (segment: Segment) => void;
  importFiles: () => void;
  addText: (time: number) => void;
  addZoom: (time: number) => void;
  addPicture: (time: number) => void;
  addSound: (time: number) => void;
  addEffect: (path: string, time: number) => void;
}

const FADES = [0, 0.5, 1, 2, 3];
const fadeLabel = (seconds: number) => (seconds === 0 ? "Off" : `${seconds} s`);

const fades = (value: number, longest: number, pick: (seconds: number) => void): MenuList =>
  FADES.map((seconds) => ({ label: fadeLabel(seconds), checked: Math.abs(value - Math.min(seconds, longest)) < 0.01, disabled: seconds > 0 && seconds > longest + 0.01, run: () => pick(seconds) }));

const editing = (selection: Selection, commands: Commands, canRemove = true): MenuList => [
  { label: "Cut", icon: Scissors, keys: "Ctrl+X", disabled: !canRemove, run: () => commands.cut(selection) },
  { label: "Copy", icon: Copy, keys: "Ctrl+C", run: () => commands.copy(selection) },
  { label: "Duplicate", icon: CopyPlus, keys: "Ctrl+D", run: () => commands.duplicate(selection) },
  { label: "Delete", icon: Trash2, keys: "Del", danger: true, disabled: !canRemove, run: () => commands.remove(selection) },
];

export const addEntries = (time: number, commands: Commands): MenuList => [
  { label: "Text", icon: Type, keys: "T", run: () => commands.addText(time) },
  { label: "Zoom", icon: ScanSearch, keys: "Z", run: () => commands.addZoom(time) },
  { label: "Picture", icon: ImagePlus, run: () => commands.addPicture(time) },
  { label: "Music or audio file", icon: Music, run: () => commands.addSound(time) },
  { label: "Sound effect", icon: AudioLines, items: EFFECT_LIST.map((effect) => ({ label: effect.name, run: () => commands.addEffect(effect.path, time) })) },
  { label: "Another video", icon: Film, run: commands.importFiles },
];

function segmentMenu(project: Project, segment: Segment, time: number, commands: Commands): MenuList {
  const index = project.segments.indexOf(segment);
  const length = segmentLength(segment);
  const selection: Selection = { kind: "segment", id: segment.id };
  const edit = (values: Partial<Segment>) => commands.change((current) => editSegment(current, segment.id, values));
  const moving = !segment.freeze;
  return [
    { label: "Split here", icon: SquareSplitHorizontal, keys: "S", run: () => commands.splitAt(null, time) },
    { label: "Trim start to here", icon: ArrowRight, keys: "Q", run: () => commands.change((current) => trimToPlayhead(current, time, "start")) },
    { label: "Trim end to here", icon: ArrowLeft, keys: "W", run: () => commands.change((current) => trimToPlayhead(current, time, "end")) },
    { label: "Freeze this frame", icon: Snowflake, keys: "F", disabled: !moving, run: () => commands.freeze(time) },
    { label: "Save as its own clip", icon: Save, run: () => commands.saveClip(segment) },
    null,
    { label: "Speed", icon: Gauge, disabled: !moving, items: SPEEDS.map((speed) => ({ label: `${speed}×`, checked: segment.speed === speed, run: () => edit({ speed }) })) },
    { label: "Color look", icon: Palette, items: PRESETS.map(([label, look]) => ({ label, checked: JSON.stringify(look) === JSON.stringify(segment.look), run: () => edit({ look }) })) },
    { label: "Motion blur", icon: Wind, disabled: !moving, items: ([["Off", 0], ["Light", 25], ["Medium", 50], ["Heavy", 100]] as const).map(([label, motionBlur]) => ({ label, checked: segment.motionBlur === motionBlur, run: () => edit({ motionBlur }) })) },
    { label: "Transition in", icon: Sparkles, disabled: index === 0, items: TRANSITIONS.map(([transition, label]) => ({ label, checked: segment.transition === transition, run: () => edit({ transition }) })) },
    { label: "Fade picture", icon: Film, items: [{ label: "In from black", items: fades(segment.pictureIn, length, (pictureIn) => edit({ pictureIn })) }, { label: "Out to black", items: fades(segment.pictureOut, length, (pictureOut) => edit({ pictureOut })) }] },
    null,
    { label: "Fade in sound", icon: Volume1, disabled: !moving, items: fades(segment.soundIn, length - segment.soundOut, (soundIn) => edit({ soundIn })) },
    { label: "Fade out sound", icon: Volume1, disabled: !moving, items: fades(segment.soundOut, length - segment.soundIn, (soundOut) => edit({ soundOut })) },
    { label: segment.volume === 0 ? "Unmute" : "Mute", icon: segment.volume === 0 ? Volume2 : VolumeX, disabled: !moving, run: () => edit({ volume: segment.volume === 0 ? 100 : 0 }) },
    { label: "Separate the sound", icon: AudioLines, disabled: !moving || segment.speed !== 1 || segment.volume === 0, run: () => commands.extractSound(segment) },
    null,
    { label: "Move left", icon: ArrowLeft, disabled: index === 0, run: () => commands.change((current) => moveSegment(current, segment.id, index - 1)) },
    { label: "Move right", icon: ArrowRight, disabled: index === project.segments.length - 1, run: () => commands.change((current) => moveSegment(current, segment.id, index + 1)) },
    { label: "Add here", icon: Type, items: addEntries(time, commands) },
    null,
    ...editing(selection, commands, project.segments.length > 1),
  ];
}

function itemMenu(item: AnyItem, selection: NonNullable<Selection>, time: number, commands: Commands): MenuList {
  const kind = selection.kind as "text" | "picture" | "zoom" | "sound";
  const edit = (values: Partial<TextItem & PictureItem & SoundItem>) => commands.change((current) => editItem(current, kind, item.id, values));
  const list: MenuList = [{ label: "Split here", icon: SquareSplitHorizontal, keys: "S", run: () => commands.splitAt(selection, time) }];
  if (kind === "text" || kind === "picture") {
    const shown = item as TextItem | PictureItem;
    const options = ENTRANCES.filter(([id]) => kind === "text" || id !== "type");
    const choices = (side: "enter" | "leave") => options.map(([id, label]: [Entrance, string]) => ({ label, checked: shown[side] === id, run: () => edit({ [side]: id }) }));
    list.push({ label: "Animate in", icon: Sparkles, items: choices("enter") }, { label: "Animate out", icon: Sparkles, items: choices("leave") });
  }
  if (kind === "sound") {
    const sound = item as SoundItem;
    const length = sound.end - sound.start;
    list.push(
      { label: "Fade in", icon: Volume1, items: fades(sound.soundIn, length - sound.soundOut, (soundIn) => edit({ soundIn })) },
      { label: "Fade out", icon: Volume1, items: fades(sound.soundOut, length - sound.soundIn, (soundOut) => edit({ soundOut })) },
      { label: sound.volume === 0 ? "Unmute" : "Mute", icon: sound.volume === 0 ? Volume2 : VolumeX, run: () => edit({ volume: sound.volume === 0 ? 100 : 0 }) },
    );
  }
  return [...list, null, ...editing(selection, commands)];
}

export function menuFor(project: Project, selection: Selection, time: number, commands: Commands): MenuList {
  const segment = selection?.kind === "segment" ? project.segments.find((other) => other.id === selection.id) : undefined;
  if (segment) return segmentMenu(project, segment, time, commands);
  const item = findItem(project, selection);
  if (item && selection) return itemMenu(item, selection, time, commands);
  return [
    ...addEntries(time, commands),
    null,
    { label: "Split here", icon: SquareSplitHorizontal, keys: "S", disabled: time <= 0 || time >= projectLength(project), run: () => commands.splitAt(null, time) },
    { label: "Paste", icon: ClipboardPaste, keys: "Ctrl+V", disabled: !commands.canPaste, run: () => commands.paste(time) },
  ];
}
