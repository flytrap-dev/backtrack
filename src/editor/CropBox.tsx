import type { PointerEvent as ReactPointerEvent } from "react";
import type { Rect } from "./project";

const SMALLEST = 0.08;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function CropBox({ crop, area, onChange }: { crop: Rect; area: { left: number; top: number; width: number; height: number }; onChange: (crop: Rect) => void }) {
  const drag = (horizontal: -1 | 0 | 1, vertical: -1 | 0 | 1) => (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const from = { x: event.clientX, y: event.clientY };
    const move = (next: PointerEvent) => {
      const dx = (next.clientX - from.x) / area.width;
      const dy = (next.clientY - from.y) / area.height;
      if (horizontal === 0 && vertical === 0) {
        onChange({ ...crop, x: clamp(crop.x + dx, 0, 1 - crop.width), y: clamp(crop.y + dy, 0, 1 - crop.height) });
        return;
      }
      const right = crop.x + crop.width;
      const bottom = crop.y + crop.height;
      const x = horizontal < 0 ? clamp(crop.x + dx, 0, right - SMALLEST) : crop.x;
      const y = vertical < 0 ? clamp(crop.y + dy, 0, bottom - SMALLEST) : crop.y;
      const newRight = horizontal > 0 ? clamp(right + dx, crop.x + SMALLEST, 1) : right;
      const newBottom = vertical > 0 ? clamp(bottom + dy, crop.y + SMALLEST, 1) : bottom;
      onChange({ x, y, width: newRight - x, height: newBottom - y });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const corners: [-1 | 1, -1 | 1][] = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  return (
    <div className="crop-area" style={area}>
      <div className="crop-box" onPointerDown={drag(0, 0)} style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.width * 100}%`, height: `${crop.height * 100}%` }}>
        {corners.map(([horizontal, vertical]) => <i key={`${horizontal}${vertical}`} onPointerDown={drag(horizontal, vertical)} style={{ left: horizontal < 0 ? 0 : "100%", top: vertical < 0 ? 0 : "100%", cursor: horizontal === vertical ? "nwse-resize" : "nesw-resize" }} />)}
      </div>
    </div>
  );
}
