import { open as chooseFile } from "@tauri-apps/plugin-dialog";
import { Frame, Image as ImageIcon, SlidersHorizontal, Trash2, Volume2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { Segmented, Slider, Toggle } from "../ui";
import { COLORS, GRADIENTS, paintBackground, WALLPAPERS } from "./compose";
import type { Aspect, Background, Project } from "./project";
import type { Change, Selection } from "./Timeline";

export type Tab = "background" | "frame" | "sound" | "selected";

const TABS: [Tab, string, typeof Frame][] = [["frame", "Frame", Frame], ["background", "Background", ImageIcon], ["sound", "Sound", Volume2], ["selected", "Selected item", SlidersHorizontal]];
const CORNERS: [number, string][] = [[0, "Square"], [18, "Soft"], [40, "Round"], [80, "Full"]];

function Swatch({ background, chosen, label, onPick }: { background: Background; chosen: boolean; label: string; onPick: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (context) paintBackground(context, 120, 90, background, null);
  }, [background.kind, background.value]);
  return <button className={`swatch ${chosen ? "chosen" : ""}`} aria-label={label} aria-pressed={chosen} onClick={onPick}><canvas ref={canvas} width={120} height={90} /></button>;
}

interface Props {
  project: Project;
  change: Change;
  selection: Selection;
  select: (selection: Selection) => void;
  tab: Tab;
  setTab: (tab: Tab) => void;
  still: boolean;
  loadImage: (path: string) => Promise<void>;
}

export function Inspector({ project, change, selection, select, tab, setTab, still, loadImage }: Props) {
  const set = <K extends keyof Project>(key: K, value: Project[K]) => change((current) => ({ ...current, [key]: value }), key);
  const swatches = (kind: Background["kind"], values: string[]) => (
    <div className="swatches">
      {values.map((value) => <Swatch key={value} label={value} background={{ kind, value }} chosen={project.background.kind === kind && project.background.value === value} onPick={() => change((current) => ({ ...current, background: { kind, value }, padding: current.padding || 30 }))} />)}
    </div>
  );
  const pickImage = async () => {
    const path = await chooseFile({ multiple: false, filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }] });
    if (path) await loadImage(path);
  };
  const text = selection?.kind === "text" ? project.texts.find((item) => item.id === selection.id) : undefined;
  const zoom = selection?.kind === "zoom" ? project.zooms.find((item) => item.id === selection.id) : undefined;
  const segment = selection?.kind === "segment" ? project.segments.find((item) => item.id === selection.id) : undefined;
  const editText = (values: Partial<NonNullable<typeof text>>) => change((current) => ({ ...current, texts: current.texts.map((item) => (item.id === text?.id ? { ...item, ...values } : item)) }), `text-${text?.id}`);
  const editZoom = (values: Partial<NonNullable<typeof zoom>>) => change((current) => ({ ...current, zooms: current.zooms.map((item) => (item.id === zoom?.id ? { ...item, ...values } : item)) }), `zoom-${zoom?.id}`);
  const removeSelected = () => {
    const id = selection?.id;
    change((current) => ({
      ...current,
      texts: current.texts.filter((item) => item.id !== id),
      zooms: current.zooms.filter((item) => item.id !== id),
      segments: current.segments.length > 1 ? current.segments.filter((item) => item.id !== id) : current.segments,
    }));
    select(null);
  };
  return (
    <aside className="inspector">
      <div className="tab-rail" role="tablist">
        {TABS.filter(([id]) => !still || id !== "sound").map(([id, label, Icon]) => <button key={id} role="tab" aria-selected={tab === id} aria-label={label} title={label} onClick={() => setTab(id)}><Icon size={18} /></button>)}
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
            <label className="color-row">Color<input type="color" value={project.borderColor} onChange={(event) => set("borderColor", event.target.value)} /></label>
            <h3>Shadow</h3>
            <Slider label="Strength" value={project.shadow} onChange={(value) => set("shadow", value)} />
          </>
        )}
        {tab === "sound" && (
          <>
            <h3>Sound</h3>
            <Slider label="Volume" unit="%" value={project.volume} onChange={(value) => set("volume", value)} />
            <div className="setting"><span><b>Mute</b><small>Leaves the audio track out of the export</small></span><Toggle label="Mute" on={project.volume === 0} onChange={(on) => set("volume", on ? 0 : 100)} /></div>
          </>
        )}
        {tab === "selected" && (
          <>
            {!text && !zoom && !segment && <><h3>Nothing selected</h3><p className="hint">Click a clip, text or zoom on the timeline to change it.</p></>}
            {text && (
              <>
                <h3>Text</h3>
                <textarea aria-label="Text" rows={3} value={text.text} onChange={(event) => editText({ text: event.target.value })} />
                <Slider label="Size" min={2} max={20} step={0.5} value={text.size} onChange={(size) => editText({ size })} />
                <label className="color-row">Color<input type="color" value={text.color} onChange={(event) => editText({ color: event.target.value })} /></label>
                <div className="setting"><span><b>Dark backing</b></span><Toggle label="Dark backing" on={text.backdrop} onChange={(backdrop) => editText({ backdrop })} /></div>
                <p className="hint">Drag on the preview to move it.</p>
              </>
            )}
            {zoom && (
              <>
                <h3>Zoom</h3>
                <Slider label="Amount" unit="×" min={1.1} max={5} step={0.1} value={zoom.scale} onChange={(scale) => editZoom({ scale })} />
                <p className="hint">Drag on the preview to choose where it zooms.</p>
              </>
            )}
            {segment && (
              <>
                <h3>Clip</h3>
                <Segmented id="speed" value={segment.speed} options={[[0.5, "0.5×"], [1, "1×"], [1.5, "1.5×"], [2, "2×"], [4, "4×"]]} onChange={(speed) => change((current) => ({ ...current, segments: current.segments.map((item) => (item.id === segment.id ? { ...item, speed } : item)) }))} />
                <p className="hint">Drag the ends on the timeline to trim.</p>
              </>
            )}
            {(text || zoom || (segment && project.segments.length > 1)) && <button className="row-button danger-text" onClick={removeSelected}><Trash2 size={14} />Delete</button>}
          </>
        )}
      </div>
    </aside>
  );
}
