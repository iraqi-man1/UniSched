import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn, onTop } from "../../lib/utils";

export interface MenuItem { label: ReactNode; icon?: ReactNode; shortcut?: string; danger?: boolean; disabled?: boolean; run: () => void }
export type MenuEntry = MenuItem | "sep";
type Open = (e: { clientX: number; clientY: number; preventDefault: () => void }, items: MenuEntry[]) => void;
const Ctx = createContext<Open>(() => {});

/** Our own context menu. The browser one is disabled everywhere (see App). */
export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const open = useCallback<Open>((e, items) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items }); }, []);
  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.min(menu.x, innerWidth - r.width - 8), y: Math.min(menu.y, innerHeight - r.height - 8) });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setMenu(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    addEventListener("mousedown", close);
    addEventListener("scroll", close, true);
    addEventListener("keydown", key);
    return () => { removeEventListener("mousedown", close); removeEventListener("scroll", close, true); removeEventListener("keydown", key); };
  }, [menu]);
  return (
    <Ctx.Provider value={open}>
      {children}
      {menu && createPortal(
        <div ref={(el) => { ref.current = el; onTop(el); }} role="menu" className="u-menu fixed z-[9600] min-w-48 rounded-lg border border-border bg-surface p-1 shadow-xl"
          style={{ left: pos.x || menu.x, top: pos.y || menu.y, transformOrigin: "top left" }}>
          {menu.items.map((it, i) =>
            it === "sep" ? <div key={i} className="my-1 h-px bg-border" /> : (
              <button
                key={i} role="menuitem" disabled={it.disabled} style={{ animationDelay: `${i * 18}ms` }}
                onClick={() => { setMenu(null); it.run(); }}
                className={cn("flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-start text-[13px] hover:bg-surface-2 disabled:opacity-40 [&_svg]:size-4",
                  it.danger ? "text-danger hover:bg-danger-soft" : "[&_svg]:text-muted")}
              >
                {it.icon}
                <span className="flex-1">{it.label}</span>
                {it.shortcut && <span dir="ltr" className="text-[11px] text-muted">{it.shortcut}</span>}
              </button>
            ),
          )}
        </div>,
        document.body,
      )}
    </Ctx.Provider>
  );
}
export const useContextMenu = () => useContext(Ctx);
