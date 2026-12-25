import { NEUTRAL, type Look, type TextItem, type TransitionKind, type Entrance } from "./project";

export const PRESETS: [string, Look][] = [
  ["Original", NEUTRAL],
  ["Vivid", { ...NEUTRAL, saturation: 38, contrast: 14, sharpness: 15 }],
  ["Cinema", { ...NEUTRAL, contrast: 18, saturation: -12, warmth: 14, fade: 14, vignette: 32 }],
  ["Warm", { ...NEUTRAL, warmth: 34, saturation: 10, exposure: 4 }],
  ["Cold", { ...NEUTRAL, warmth: -36, contrast: 8 }],
  ["Mono", { ...NEUTRAL, saturation: -100, contrast: 20 }],
  ["Faded", { ...NEUTRAL, fade: 48, saturation: -20, grain: 14 }],
  ["Night", { ...NEUTRAL, exposure: -28, warmth: -22, contrast: 12, vignette: 45 }],
  ["Punch", { ...NEUTRAL, contrast: 42, saturation: 22, sharpness: 35 }],
];

export const SLIDERS: [keyof Look, string, number][] = [
  ["exposure", "Brightness", -100],
  ["contrast", "Contrast", -100],
  ["saturation", "Saturation", -100],
  ["warmth", "Warmth", -100],
  ["tint", "Tint", -100],
  ["fade", "Fade", 0],
  ["sharpness", "Sharpness", 0],
  ["vignette", "Vignette", 0],
  ["grain", "Grain", 0],
];

export const TRANSITIONS: [TransitionKind, string][] = [["none", "None"], ["dissolve", "Dissolve"], ["black", "Through black"], ["white", "Flash white"], ["slide", "Slide"], ["zoom", "Zoom in"], ["blur", "Blur"]];
export const ENTRANCES: [Entrance, string][] = [["none", "None"], ["fade", "Fade"], ["pop", "Pop"], ["rise", "Rise"], ["slide", "Slide"], ["type", "Typewriter"]];
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4, 8];

const PLAIN: Partial<TextItem> = { font: "Geist Variable", bold: true, italic: false, spacing: 0, outline: 0, outlineColor: "#000000", shadow: 0, glow: 0, backdrop: false, color: "#ffffff" };
export const TEXT_STYLES: [string, Partial<TextItem>][] = [
  ["Caption", { ...PLAIN, backdrop: true, backdropColor: "#0c0d10" }],
  ["Clean", { ...PLAIN, shadow: 55 }],
  ["Outline", { ...PLAIN, outline: 55 }],
  ["Impact", { ...PLAIN, font: "Impact", bold: false, outline: 60, spacing: 2 }],
  ["Neon", { ...PLAIN, color: "#7fd4ff", glow: 80, font: "Bahnschrift" }],
  ["Label", { ...PLAIN, color: "#101114", backdrop: true, backdropColor: "#ffd84a" }],
];
