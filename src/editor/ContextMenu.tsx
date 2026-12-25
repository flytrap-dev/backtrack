import { Check, ChevronRight, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

export interface MenuEntry { label: string; icon?: LucideIcon; keys?: string; run?: () => void; items?: MenuList; checked?: boolean; disabled?: boolean; danger?: boolean }
export type MenuList = (MenuEntry | null)[];
export interface MenuState { x: number; y: number; entries: MenuList }

const MARGIN = 8;

function Panel({ entries, close, x, y, beside }: { entries: MenuList; close: () => void; x: number; y: number; beside?: number }) {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: x, top: y });
  const [open, setOpen] = useState<{ index: number; x: number; y: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const { offsetWidth: width, offsetHeight: height } = panel.current!;
    const flips = x + width > window.innerWidth - MARGIN;
    const left = beside !== undefined && flips ? x - width - beside : Math.min(x, window.innerWidth - width - MARGIN);
    setPlace({ left: Math.max(MARGIN, left), top: Math.max(MARGIN, Math.min(y, window.innerHeight - height - MARGIN)) });
    panel.current!.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [beside, x, y]);
  const expand = (index: number, button: HTMLElement) => {
    const bounds = button.getBoundingClientRect();
    setOpen({ index, x: bounds.right + 4, y: bounds.top - 6, width: bounds.width + 8 });
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    const buttons = [...panel.current!.querySelectorAll<HTMLButtonElement>(":scope > button:not(:disabled)")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") buttons.at((at + (event.key === "ArrowDown" ? 1 : -1)) % buttons.length)?.focus();
    else if (event.key === "ArrowRight" && buttons[at]?.ariaHasPopup) buttons[at].click();
    else if (event.key === "ArrowLeft" && open) setOpen(null);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const child = open && entries[open.index]?.items;
  return (
    <>
      <div ref={panel} role="menu" className="context-menu" style={place} onKeyDown={onKeyDown}>
        {entries.map((entry, index) => {
          if (!entry) return <hr key={index} />;
          const { icon: Icon } = entry;
          return (
            <button key={index} role="menuitem" aria-haspopup={entry.items ? "menu" : undefined} disabled={entry.disabled} className={`${entry.danger ? "danger-text" : ""} ${open?.index === index ? "open" : ""}`}
              onPointerEnter={(event) => (entry.items ? expand(index, event.currentTarget) : setOpen(null))}
              onClick={(event) => { if (entry.items) return expand(index, event.currentTarget); close(); entry.run?.(); }}>
              <span>{entry.checked ? <Check size={14} /> : Icon && <Icon size={14} />}</span>
              {entry.label}
              {entry.items ? <ChevronRight size={14} /> : entry.keys && <kbd>{entry.keys}</kbd>}
            </button>
          );
        })}
      </div>
      {child && <Panel key={open.index} entries={child} close={close} x={open.x} y={open.y} beside={open.width} />}
    </>
  );
}

export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  useEffect(() => {
    const outside = (event: Event) => { if (!(event.target instanceof Element && event.target.closest(".context-menu"))) onClose(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("wheel", outside, true);
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("wheel", outside, true);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  return <Panel key={`${menu.x}-${menu.y}`} entries={menu.entries} close={onClose} x={menu.x} y={menu.y} />;
}
