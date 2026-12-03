import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { cn, onTop } from "../../lib/utils";

export interface Option<T extends string | number> { value: T; label: ReactNode; hint?: ReactNode; group?: string; icon?: ReactNode; text?: string }

/** Custom dropdown. Never the native popup. Optional free-text "other" row. */
export function Select<T extends string | number>({
  value, onChange, options, placeholder, className, other, otherLabel, ariaLabel, size = "md", disabled,
}: {
  value: T | null | undefined; onChange: (v: T) => void; options: Option<T>[]; placeholder?: ReactNode; className?: string;
  other?: (text: string) => void; otherLabel?: string; ariaLabel?: string; size?: "sm" | "md"; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [otherText, setOtherText] = useState("");
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; up: boolean }>({ top: 0, left: 0, width: 0, up: false });
  const current = options.find((o) => o.value === value);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const h = Math.min(320, options.length * 34 + (other ? 48 : 0) + 12);
    const up = r.bottom + h > innerHeight - 8 && r.top > h;
    setPos({ top: up ? r.top - h - 4 : r.bottom + 4, left: r.left, width: Math.max(r.width, 180), up });
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
  }, [open, options, other, value]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const onScroll = (e: Event) => { if (!menu.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener("mousedown", close);
    addEventListener("scroll", onScroll, true);
    addEventListener("resize", () => setOpen(false), { once: true });
    return () => { removeEventListener("mousedown", close); removeEventListener("scroll", onScroll, true); };
  }, [open]);

  useEffect(() => {
    menu.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (o: Option<T>) => { onChange(o.value); setOpen(false); btn.current?.focus(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); setOpen(true); return; }
    if (!open) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (options[active]) pick(options[active]); }
    else if (e.key === "Escape" || e.key === "Tab") { e.stopPropagation(); setOpen(false); }
  };

  let lastGroup: string | undefined;
  return (
    <>
      <button
        ref={btn} type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)} onKeyDown={onKey}
        className={cn(
          "u-press flex w-full items-center gap-2 rounded-md border border-border-strong/80 bg-surface px-3 text-start text-sm hover:bg-surface-2 focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50",
          size === "sm" ? "h-8" : "h-9", className,
        )}
      >
        {current?.icon}
        <span className={cn("min-w-0 flex-1 truncate", !current && "text-muted")}>{current?.label ?? placeholder ?? "—"}</span>
        {current?.hint && <span className="truncate text-xs text-muted">{current.hint}</span>}
        <ChevronDown className={cn("size-4 shrink-0 text-muted transition-transform duration-200", open && "rotate-180")} />
      </button>
      {open && createPortal(
        <div
          ref={(el) => { menu.current = el; onTop(el); }} role="listbox" onKeyDown={onKey}
          className="u-menu fixed z-[9000] max-h-80 overflow-auto rounded-lg border border-border bg-surface p-1 shadow-xl"
          style={{ top: pos.top, left: pos.left, width: pos.width, transformOrigin: pos.up ? "bottom" : "top" }}
        >
          {options.map((o, i) => {
            const head = o.group && o.group !== lastGroup ? o.group : null;
            lastGroup = o.group;
            return (
              <div key={String(o.value)}>
                {head && <div className="px-2.5 pt-2 pb-1 text-[11px] font-semibold text-muted">{head}</div>}
                <button
                  type="button" role="option" aria-selected={o.value === value} data-i={i}
                  onMouseEnter={() => setActive(i)} onClick={() => pick(o)}
                  className={cn("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-[13px]", i === active && "bg-surface-2")}
                >
                  {o.icon}
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.hint && <span className="truncate text-xs text-muted">{o.hint}</span>}
                  <Check className={cn("size-3.5 text-accent", o.value !== value && "invisible")} />
                </button>
              </div>
            );
          })}
          {other && (
            <div className="mt-1 border-t border-border p-1.5">
              <input
                value={otherText} placeholder={otherLabel}
                onChange={(e) => setOtherText(e.target.value)}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && otherText.trim()) { other(otherText.trim()); setOtherText(""); setOpen(false); } if (e.key === "Escape") setOpen(false); }}
                className="h-8 w-full rounded-md border border-border-strong/80 bg-surface px-2.5 text-[13px] focus:border-accent focus:outline-none"
              />
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
