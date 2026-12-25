import { open as chooseFile } from "@tauri-apps/plugin-dialog";
import { AlignCenter, AlignLeft, AlignRight, Bold, Frame, Image as ImageIcon, Italic, Music, Palette, Plus, SlidersHorizontal, Trash2, Type, Volume2, Wind } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Segmented, Slider, Toggle } from "../ui";
import { COLORS, FONTS, GRADIENTS, paintBackground, WALLPAPERS } from "./compose";
import { EFFECT_LIST } from "./effects";
import { ENTRANCES, PRESETS, SLIDERS, TEXT_STYLES, TRANSITIONS } from "./looks";
import { editItem, editSegment, findItem, isNeutral, locate, NEUTRAL, removeSelected, segmentLength, type Aspect, type Background, type Entrance, type PictureItem, type Project, type Segment, type Selection, type SoundItem, type TextItem, type TransitionKind, type ZoomItem } from "./project";
import type { Change } from "./Timeline";
import { IMAGES } from "./sources";

export type Tab = "background" | "frame" | "color" | "motion" | "sound" | "selected";

const TABS: [Tab, string, typeof Frame][] = [["selected", "Selected item", SlidersHorizontal], ["color", "Color", Palette], ["motion", "Motion blur", Wind], ["sound", "Sound", Volume2], ["frame", "Frame", Frame], ["background", "Background", ImageIcon]];
const CORNERS: [number, string][] = [[0, "Square"], [18, "Soft"], [40, "Round"], [80, "Full"]];

function Swatch({ background, chosen, label, onPick }: { background: Background; chosen: boolean; label: string; onPick: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (context) paintBackground(context, 120, 90, background, null);
  }, [background.kind, background.value]);
  return <button className={`swatch ${chosen ? "chosen" : ""}`} aria-label={label} aria-pressed={chosen} onClick={onPick}><canvas ref={canvas} width={120} height={90} /></button>;
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return <label className="choice"><span>{label}</span><select value={value} onChange={(event) => onChange(event.target.value as T)}>{options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>;
}
const Color = ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => <label className="color-row">{label}<input type="color" value={value} onChange={(event) => onChange(event.target.value)} /></label>;
const Setting = ({ label, detail, on, onChange }: { label: string; detail?: string; on: boolean; onChange: (on: boolean) => void }) => <div className="setting"><span><b>{label}</b>{detail && <small>{detail}</small>}</span><Toggle label={label} on={on} onChange={onChange} /></div>;
const Chips = ({ children }: { children: ReactNode }) => <div className="chips">{children}</div>;

interface Props {
  project: Project;
  time: number;
  change: Change;
  selection: Selection;
  select: (selection: Selection) => void;
  tab: Tab;
  setTab: (tab: Tab) => void;
  still: boolean;
  loadImage: (path: string) => Promise<void>;
  addText: () => void;
  addSound: () => void;
  addEffect: (path: string) => void;
}

export function Inspector({ project, time, change, selection, select, tab, setTab, still, loadImage, addText, addSound, addEffect }: Props) {
  const set = <K extends keyof Project>(key: K, value: Project[K]) => change((current) => ({ ...current, [key]: value }), key);
  const swatches = (kind: Background["kind"], values: string[]) => (
    <div className="swatches">
      {values.map((value) => <Swatch key={value} label={value} background={{ kind, value }} chosen={project.background.kind === kind && project.background.value === value} onPick={() => change((current) => ({ ...current, background: { kind, value }, padding: current.padding || 30 }))} />)}
    </div>
  );
  const pickImage = async () => {
    const path = await chooseFile({ multiple: false, filters: [{ name: "Images", extensions: IMAGES }] });
    if (path) await loadImage(path);
  };
  const chosen = findItem(project, selection);
  const text = selection?.kind === "text" ? (chosen as TextItem | undefined) : undefined;
  const zoom = selection?.kind === "zoom" ? (chosen as ZoomItem | undefined) : undefined;
  const picture = selection?.kind === "picture" ? (chosen as PictureItem | undefined) : undefined;
  const sound = selection?.kind === "sound" ? (chosen as SoundItem | undefined) : undefined;
  const segment = selection?.kind === "segment" ? project.segments.find((item) => item.id === selection.id) : undefined;
  const clip = segment ?? locate(project, time).segment;
  const place = project.segments.indexOf(clip);
  const length = segmentLength(clip);
  const editText = (values: Partial<TextItem>) => change((current) => editItem<TextItem>(current, "text", text!.id, values), `text-${text?.id}-${Object.keys(values)[0]}`);
  const editPicture = (values: Partial<PictureItem>) => change((current) => editItem<PictureItem>(current, "picture", picture!.id, values), `picture-${picture?.id}-${Object.keys(values)[0]}`);
  const editSound = (values: Partial<SoundItem>) => change((current) => editItem<SoundItem>(current, "sound", sound!.id, values), `sound-${sound?.id}-${Object.keys(values)[0]}`);
  const editClip = (values: Partial<Segment>, key = Object.keys(values)[0]) => change((current) => editSegment(current, clip.id, values), `clip-${clip.id}-${key}`);
  const spread = (values: Partial<Segment>) => change((current) => ({ ...current, segments: current.segments.map((other) => ({ ...other, ...values })) }));
  const remove = () => {
    change((current) => removeSelected(current, selection));
    select(null);
  };
  const heading = (title: string) => <h3>{title}{project.segments.length > 1 && <small>Clip {place + 1} of {project.segments.length}</small>}</h3>;
  const entrances = (item: TextItem | PictureItem, edit: (values: { enter?: Entrance; leave?: Entrance }) => void, types: boolean) => {
    const options = types ? ENTRANCES : ENTRANCES.filter(([id]) => id !== "type");
    return <><Choice label="Animate in" value={item.enter} options={options} onChange={(enter) => edit({ enter })} /><Choice label="Animate out" value={item.leave} options={options} onChange={(leave) => edit({ leave })} /></>;
  };
  return (
    <aside className="inspector">
      <div className="tab-rail" role="tablist">
        {TABS.filter(([id]) => !still || (id !== "sound" && id !== "motion")).map(([id, label, Icon]) => <button key={id} role="tab" aria-selected={tab === id} aria-label={label} title={label} onClick={() => setTab(id)}><Icon size={18} /></button>)}
      </div>
      <div className="controls" role="tabpanel">
        {tab === "background" && (
          <>
            <h3>Background</h3>
            <Slider label="Padding" value={project.padding} onChange={(value) => set("padding", value)} />
            <div className="group">
              <span>Wallpapers</span>{swatches("wallpaper", WALLPAPERS)}
              <span>Gradient</span>{swatches("gradient", Object.keys(GRADIENTS))}
              <span>Color</span>{swatches("color", COLORS)}
              <button className="row-button" onClick={() => void pickImage()}>{project.background.kind === "image" ? "Change image" : "Use an image"}</button>
            </div>
            <Slider label="Blur" value={project.blur} onChange={(value) => set("blur", value)} />
            <Slider label="Noise" value={project.noise} onChange={(value) => set("noise", value)} />
            {project.padding === 0 && project.aspect === "auto" && <p className="hint">Add padding to see the background.</p>}
          </>
        )}
        {tab === "frame" && (
          <>
            <h3>Canvas</h3>
            <Segmented<Aspect> id="aspect" value={project.aspect} options={[["auto", "Auto"], ["16:9", "16:9"], ["9:16", "9:16"], ["1:1", "1:1"], ["4:3", "4:3"]]} onChange={(value) => set("aspect", value)} />
            <h3>Corners</h3>
            <div className="corners">{CORNERS.map(([radius, label]) => <button key={radius} aria-label={label} title={label} aria-pressed={project.radius === radius} onClick={() => set("radius", radius)}><i style={{ borderTopLeftRadius: 2 + radius / 4 }} /></button>)}</div>
            <Slider label="Radius" value={project.radius} onChange={(value) => set("radius", value)} />
            <h3>Border</h3>
            <Slider label="Width" value={project.border} onChange={(value) => set("border", value)} />
            <Color label="Color" value={project.borderColor} onChange={(value) => set("borderColor", value)} />
            <h3>Shadow</h3>
            <Slider label="Strength" value={project.shadow} onChange={(value) => set("shadow", value)} />
          </>
        )}
        {tab === "color" && (
          <>
            {heading("Color")}
            <Chips>{PRESETS.map(([name, look]) => <button key={name} aria-pressed={JSON.stringify(look) === JSON.stringify(clip.look)} onClick={() => editClip({ look })}>{name}</button>)}</Chips>
            {SLIDERS.map(([key, label, min]) => <Slider key={key} label={label} min={min} value={clip.look[key]} onChange={(value) => editClip({ look: { ...clip.look, [key]: value } }, key)} />)}
            {!isNeutral(clip.look) && <button className="row-button" onClick={() => editClip({ look: NEUTRAL })}>Reset color</button>}
            {project.segments.length > 1 && <button className="row-button" onClick={() => spread({ look: clip.look })}>Apply to all clips</button>}
          </>
        )}
        {tab === "motion" && (
          <>
            {heading("Motion blur")}
            <Setting label="Motion blur" detail="Smears fast movement like a real camera" on={clip.motionBlur > 0} onChange={(on) => editClip({ motionBlur: on ? 50 : 0 })} />
            {clip.motionBlur > 0 && (
              <>
                <Slider label="Strength" min={1} value={clip.motionBlur} onChange={(motionBlur) => editClip({ motionBlur })} />
                <Setting label="Keep HUD sharp" detail="Leaves crosshair, map and ammo clear" on={project.sharpHud} onChange={(on) => set("sharpHud", on)} />
                <span className="hint">Smoothness</span>
                <Segmented id="blur-samples" value={project.blurSamples} options={[[8, "Fast"], [16, "Smooth"], [32, "Best"]]} onChange={(value) => set("blurSamples", value)} />
                {clip.freeze > 0 && <p className="hint">A frozen frame has no movement to blur.</p>}
              </>
            )}
            {project.segments.length > 1 && <button className="row-button" onClick={() => spread({ motionBlur: clip.motionBlur })}>Apply to all clips</button>}
          </>
        )}
        {tab === "sound" && (
          <>
            <h3>Whole video</h3>
            <Slider label="Volume" unit="%" max={200} value={project.volume} onChange={(value) => set("volume", value)} />
            <Slider label="Bass" unit=" dB" min={-12} max={12} value={project.bass} onChange={(value) => set("bass", value)} />
            <Slider label="Treble" unit=" dB" min={-12} max={12} value={project.treble} onChange={(value) => set("treble", value)} />
            <Setting label="Even out loudness" detail="Lifts quiet parts, tames loud ones" on={project.even} onChange={(on) => set("even", on)} />
            <h3>Add sound</h3>
            <button className="row-button" onClick={addSound}><Music size={14} />Music or audio file</button>
            <Chips>{EFFECT_LIST.map((effect) => <button key={effect.path} onClick={() => addEffect(effect.path)}><Plus size={12} />{effect.name}</button>)}</Chips>
          </>
        )}
        {tab === "selected" && (
          <>
            {!text && !zoom && !segment && !picture && !sound && <><h3>Nothing selected</h3><p className="hint">{still ? "Add text, then drag it on the preview." : "Click something on the timeline to change it, or right-click it for more."}</p></>}
            {still && !text && <button className="row-button" onClick={addText}><Type size={14} />Add text</button>}
            {text && (
              <>
                <h3>Text</h3>
                <textarea aria-label="Text" id="text-content" rows={3} value={text.text} onChange={(event) => editText({ text: event.target.value })} />
                <Chips>{TEXT_STYLES.map(([name, style]) => <button key={name} onClick={() => editText(style)}>{name}</button>)}</Chips>
                <Choice label="Font" value={text.font} options={FONTS.map((font) => [font, font.replace(" Variable", "")])} onChange={(font) => editText({ font })} />
                <div className="format">
                  <button aria-label="Bold" aria-pressed={text.bold} onClick={() => editText({ bold: !text.bold })}><Bold size={15} /></button>
                  <button aria-label="Italic" aria-pressed={text.italic} onClick={() => editText({ italic: !text.italic })}><Italic size={15} /></button>
                  <hr />
                  {([["left", AlignLeft], ["center", AlignCenter], ["right", AlignRight]] as const).map(([align, Icon]) => <button key={align} aria-label={`Align ${align}`} aria-pressed={text.align === align} onClick={() => editText({ align })}><Icon size={15} /></button>)}
                </div>
                <Slider label="Size" min={2} max={40} step={0.5} value={text.size} onChange={(size) => editText({ size })} />
                <Color label="Color" value={text.color} onChange={(color) => editText({ color })} />
                <Slider label="Outline" value={text.outline} onChange={(outline) => editText({ outline })} />
                {text.outline > 0 && <Color label="Outline color" value={text.outlineColor} onChange={(outlineColor) => editText({ outlineColor })} />}
                <Slider label="Shadow" value={text.shadow} onChange={(shadow) => editText({ shadow })} />
                <Slider label="Glow" value={text.glow} onChange={(glow) => editText({ glow })} />
                <Setting label="Backing" on={text.backdrop} onChange={(backdrop) => editText({ backdrop })} />
                {text.backdrop && <Color label="Backing color" value={text.backdropColor} onChange={(backdropColor) => editText({ backdropColor })} />}
                <Slider label="Letter spacing" min={-10} max={60} value={text.spacing} onChange={(spacing) => editText({ spacing })} />
                <Slider label="Rotation" unit="°" min={-180} max={180} value={text.rotation} onChange={(rotation) => editText({ rotation })} />
                <Slider label="Opacity" unit="%" value={text.opacity} onChange={(opacity) => editText({ opacity })} />
                {!still && entrances(text, editText, true)}
              </>
            )}
            {picture && (
              <>
                <h3>Picture</h3>
                <Slider label="Size" unit="%" min={2} max={150} value={picture.size} onChange={(size) => editPicture({ size })} />
                <Slider label="Rotation" unit="°" min={-180} max={180} value={picture.rotation} onChange={(rotation) => editPicture({ rotation })} />
                <Slider label="Opacity" unit="%" value={picture.opacity} onChange={(opacity) => editPicture({ opacity })} />
                {!still && entrances(picture, editPicture, false)}
              </>
            )}
            {sound && (
              <>
                <h3>{sound.name}</h3>
                <Slider label="Volume" unit="%" max={200} value={sound.volume} onChange={(volume) => editSound({ volume })} />
                <Slider label="Fade in" unit=" s" max={Math.min(10, sound.end - sound.start - sound.soundOut)} step={0.1} value={sound.soundIn} onChange={(soundIn) => editSound({ soundIn })} />
                <Slider label="Fade out" unit=" s" max={Math.min(10, sound.end - sound.start - sound.soundIn)} step={0.1} value={sound.soundOut} onChange={(soundOut) => editSound({ soundOut })} />
              </>
            )}
            {zoom && (
              <>
                <h3>Zoom</h3>
                <Slider label="Amount" unit="×" min={1.1} max={5} step={0.1} value={zoom.scale} onChange={(scale) => change((current) => editItem<ZoomItem>(current, "zoom", zoom.id, { scale }), `zoom-${zoom.id}`)} />
                <p className="hint">Drag on the preview to choose where it zooms.</p>
              </>
            )}
            {segment && (
              <>
                {heading(segment.freeze ? "Frozen frame" : "Clip")}
                {segment.freeze ? <Slider label="Length" unit=" s" min={0.1} max={10} step={0.1} value={segment.freeze} onChange={(freeze) => editClip({ freeze })} /> : (
                  <>
                    <Slider label="Speed" unit="×" min={0.1} max={8} step={0.05} value={segment.speed} onChange={(speed) => editClip({ speed })} />
                    <Slider label="Volume" unit="%" max={200} value={segment.volume} onChange={(volume) => editClip({ volume })} />
                    <Slider label="Sound fade in" unit=" s" max={Math.min(10, length - segment.soundOut)} step={0.1} value={segment.soundIn} onChange={(soundIn) => editClip({ soundIn })} />
                    <Slider label="Sound fade out" unit=" s" max={Math.min(10, length - segment.soundIn)} step={0.1} value={segment.soundOut} onChange={(soundOut) => editClip({ soundOut })} />
                  </>
                )}
                <Slider label="Picture fade in" unit=" s" max={Math.min(10, length)} step={0.1} value={segment.pictureIn} onChange={(pictureIn) => editClip({ pictureIn })} />
                <Slider label="Picture fade out" unit=" s" max={Math.min(10, length)} step={0.1} value={segment.pictureOut} onChange={(pictureOut) => editClip({ pictureOut })} />
                {place > 0 && (
                  <>
                    <Choice<TransitionKind> label="Transition in" value={segment.transition} options={TRANSITIONS} onChange={(transition) => editClip({ transition })} />
                    {segment.transition !== "none" && <Slider label="Transition length" unit=" s" min={0.1} max={2} step={0.1} value={segment.transitionLength} onChange={(transitionLength) => editClip({ transitionLength })} />}
                  </>
                )}
              </>
            )}
            {(chosen || (segment && project.segments.length > 1)) && <button className="row-button danger-text" onClick={remove}><Trash2 size={14} />Delete</button>}
          </>
        )}
      </div>
    </aside>
  );
}
