import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn, num } from "../../lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("u-skel h-4", className)} />;
}

/** Animated line illustration + title + one sentence + one action. */
export function EmptyState({ icon, title, body, action, className }: { icon: ReactNode; title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("u-rise grid justify-items-center gap-3 px-6 py-14 text-center", className)}>
      <div className="relative grid size-20 place-items-center">
        <svg viewBox="0 0 80 80" className="absolute inset-0 text-accent/40">
          <circle cx="40" cy="40" r="36" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 6" style={{ animation: "spin 24s linear infinite" }} />
        </svg>
        <span className="u-pop grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent [&_svg]:size-7 [&_svg]:stroke-[1.6]">{icon}</span>
      </div>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {body && <p className="max-w-md text-[13.5px] text-muted">{body}</p>}
      {action && <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function CountUp({ value, className }: { value: number; className?: string }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const reduce = document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setV(value); return; }
    let raf = 0;
    const start = performance.now();
    const from = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 700);
      setV(Math.round(from + (value - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className={cn("tabular", className)}>{num(v)}</span>;
}

/** Big success overlay with a drawn check, ring burst and key numbers. */
export function Celebrate({ open, onClose, title, stats }: { open: boolean; onClose: () => void; title: ReactNode; stats: { label: ReactNode; value: number }[] }) {
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(onClose, 2600);
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => { clearTimeout(t); removeEventListener("keydown", k); };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[9400] grid place-items-center bg-black/30 backdrop-blur-[2px]" style={{ animation: "u-fade 200ms" }} onClick={onClose}>
      <div className="u-dialog grid justify-items-center gap-4 rounded-2xl border border-border bg-surface px-12 py-9 shadow-2xl">
        <div className="relative grid size-20 place-items-center">
          <span className="u-burst absolute inset-0 rounded-full border-4 border-accent" />
          <span className="u-pop grid size-20 place-items-center rounded-full bg-accent text-accent-fg">
            <svg viewBox="0 0 24 24" className="size-10"><path className="u-draw" d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </div>
        <h2 className="font-kufi text-xl font-bold">{title}</h2>
        <div className="flex gap-8">
          {stats.map((s, i) => (
            <div key={i} className="grid justify-items-center">
              <CountUp value={s.value} className="text-[28px] font-bold leading-none" />
              <span className="mt-1 text-xs text-muted">{s.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Floating bar for multi-selected rows. */
export function SelectionBar({ count, label, children, onClear, clearLabel }: { count: number; label: ReactNode; children: ReactNode; onClear: () => void; clearLabel: string }) {
  if (!count) return null;
  return createPortal(
    <div className="u-bar-up fixed bottom-6 left-1/2 z-[8000] flex items-center gap-2 rounded-xl border border-white/10 bg-sidebar px-3 py-2 text-sidebar-strong shadow-2xl">
      <span className="px-2 text-[13px] font-semibold">{label}</span>
      <span className="h-5 w-px bg-white/15" />
      {children}
      <button onClick={onClear} className="u-press rounded-md px-2.5 py-1.5 text-[13px] text-sidebar-fg hover:bg-white/10">{clearLabel}</button>
    </div>,
    document.body,
  );
}

export function BarAction({ children, onClick, danger }: { children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={cn("u-press inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium hover:bg-white/10 [&_svg]:size-4", danger ? "text-[#ff9b91]" : "text-sidebar-strong")}>
      {children}
    </button>
  );
}
