import type { PointerEvent as ReactPointerEvent } from "react";
import type { Box } from "./compose";

export function Handles({ box, scale, onResize }: { box: Box; scale: number; onResize: (ratio: number) => void }) {
  const resize = (event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
    const center = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    const reach = (at: { clientX: number; clientY: number }) => Math.max(4, Math.hypot(at.clientX - center.x, at.clientY - center.y));
    const from = reach(event);
    const move = (next: PointerEvent) => onResize(reach(next) / from);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div className="handles" style={{ left: box.x * scale, top: box.y * scale, width: box.width * scale, height: box.height * scale, rotate: `${box.rotation}deg` }}>
      {[0, 1, 2, 3].map((corner) => <i key={corner} onPointerDown={resize} style={{ left: corner % 2 ? "100%" : 0, top: corner > 1 ? "100%" : 0, cursor: corner === 0 || corner === 3 ? "nwse-resize" : "nesw-resize" }} />)}
    </div>
  );
}
