const RATE = 48_000;
type Shape = (time: number, noise: () => number, phase: (frequency: number) => number) => number;
interface Effect { name: string; length: number; shape: Shape }

const TURN = Math.PI * 2;
const fall = (time: number, rate: number) => Math.exp(-time * rate);

const EFFECTS: Record<string, Effect> = {
  whoosh: { name: "Whoosh", length: 0.7, shape: (time, noise) => noise() * Math.sin((time / 0.7) * Math.PI) ** 3 * 1.6 },
  impact: { name: "Impact", length: 1.6, shape: (time, noise, phase) => Math.sin(phase(38 + 90 * fall(time, 14))) * fall(time, 3.2) * 0.95 + noise() * fall(time, 26) * 0.9 },
  riser: { name: "Riser", length: 2, shape: (time, noise, phase) => (Math.sin(phase(110 * 2 ** (time * 1.6))) * 0.35 + noise() * 0.7) * (time / 2) ** 2 * Math.min(1, (2 - time) * 40) },
  pop: { name: "Pop", length: 0.14, shape: (time, _, phase) => Math.sin(phase(320 + 900 * (time / 0.14))) * fall(time, 24) * Math.min(1, time * 900) },
  click: { name: "Click", length: 0.06, shape: (time, noise, phase) => (noise() * 0.6 + Math.sin(phase(2100)) * 0.5) * fall(time, 130) },
  ding: { name: "Ding", length: 1.4, shape: (time) => (Math.sin(time * TURN * 1318) * 0.45 + Math.sin(time * TURN * 2637) * 0.2 + Math.sin(time * TURN * 3951) * 0.08) * fall(time, 4) * Math.min(1, time * 600) },
};

const PREFIX = "effect:";
export const EFFECT_LIST = Object.entries(EFFECTS).map(([id, { name, length }]) => ({ path: PREFIX + id, name, length }));
export const isEffect = (path: string) => path.startsWith(PREFIX);

export function makeEffect(path: string): AudioBuffer {
  const id = path.slice(PREFIX.length);
  const { length, shape } = EFFECTS[id] ?? EFFECTS.click;
  const buffer = new AudioBuffer({ length: Math.round(length * RATE), numberOfChannels: 2, sampleRate: RATE });
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    let seed = 1031 + channel * 97;
    let soft = 0;
    let turn = 0;
    for (let index = 0; index < data.length; index += 1) {
      const time = index / RATE;
      const cutoff = id === "whoosh" ? 0.03 + 0.22 * Math.sin((time / length) * Math.PI) : id === "riser" ? 0.02 + 0.3 * (time / length) : 0.35;
      const noise = () => {
        seed = (seed * 16807) % 2147483647;
        soft += ((seed / 1073741824) - 1 - soft) * cutoff;
        return soft;
      };
      const phase = (frequency: number) => (turn += (frequency * TURN) / RATE);
      data[index] = Math.max(-1, Math.min(1, shape(time, noise, phase)));
    }
  }
  return buffer;
}
