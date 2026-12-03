import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "../../lib/utils";

export function Switch({ checked, onChange, label, hint, disabled, className, size = "md", ariaLabel }: {
  checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; hint?: ReactNode; disabled?: boolean; className?: string;
  size?: "sm" | "md"; ariaLabel?: string;
}) {
  const sm = size === "sm";
  return (
    <label className={cn("flex cursor-default select-none items-start gap-3", disabled && "opacity-50", className)}>
      <button
        type="button" role="switch" aria-checked={checked} disabled={disabled} aria-label={ariaLabel}
        onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
        className={cn(
          "relative shrink-0",
          sm ? "h-4 w-7" : "mt-0.5 h-5 w-9",
          " rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          checked ? "border-brand bg-brand" : "border-border-strong bg-surface-2",
        )}
      >
        <span
          className={cn("absolute top-1/2 -translate-y-1/2 rounded-full bg-white shadow-sm", sm ? "size-2.5" : "size-3.5")}
          style={{ insetInlineStart: checked ? (sm ? "calc(100% - 13px)" : "calc(100% - 17px)") : "2px", transition: "inset-inline-start 260ms var(--ease-spring)" }}
        />
      </button>
      {(label || hint) && (
        <span className="grid gap-0.5">
          {label && <span className="text-[13px] font-medium">{label}</span>}
          {hint && <span className="text-xs text-muted">{hint}</span>}
        </span>
      )}
    </label>
  );
}

export function Segmented<T extends string>({ value, onChange, options, size = "md", className }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; icon?: ReactNode }[]; size?: "sm" | "md"; className?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLElement>(`[data-v="${CSS.escape(value)}"]`);
    if (el) setPill({ left: el.offsetLeft, width: el.offsetWidth });
  }, [value, options.length]);
  return (
    <div ref={wrap} role="radiogroup" className={cn("relative inline-flex rounded-md border border-border bg-surface-2 p-0.5", className)}>
      {pill && (
        <span className="nav-pill absolute top-0.5 bottom-0.5 rounded-[5px] border border-border bg-surface shadow-sm" style={{ left: pill.left, width: pill.width }} />
      )}
      {options.map((o) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={value === o.value} data-v={o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "relative z-10 inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-3 font-medium transition-colors [&_svg]:size-3.5",
            size === "sm" ? "h-7 text-xs" : "h-[30px] text-[13px]",  // md: 36px in all, like an input
            value === o.value ? "text-fg" : "text-muted hover:text-fg",
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Checkbox({ checked, onChange, label, indeterminate, className, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; indeterminate?: boolean; className?: string; disabled?: boolean;
}) {
  return (
    <label className={cn("inline-flex select-none items-center gap-2", disabled && "opacity-50", className)} onClick={(e) => e.stopPropagation()}>
      <button
        type="button" role="checkbox" aria-checked={indeterminate ? "mixed" : checked} disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "grid size-4 shrink-0 place-items-center rounded-[4px] border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          checked || indeterminate ? "border-brand bg-brand text-brand-fg" : "border-border-strong bg-surface hover:border-accent",
        )}
      >
        {checked && !indeterminate && (
          <svg viewBox="0 0 16 16" className="size-3"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ strokeDasharray: 16, strokeDashoffset: 0, animation: "u-draw 220ms var(--ease-out)" }} /></svg>
        )}
        {indeterminate && <span className="h-0.5 w-2 rounded bg-current" />}
      </button>
      {label && <span className="text-[13px]">{label}</span>}
    </label>
  );
}

export function NumberField({ value, onChange, min = 0, max = 999, className, ariaLabel }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; className?: string; ariaLabel?: string;
}) {
  const clamp = (n: number) => Math.max(min, Math.min(max, Number.isFinite(n) ? n : min));
  return (
    <div className={cn("inline-flex h-9 items-center rounded-md border border-border-strong/80 bg-surface focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/40", className)}>
      <button type="button" aria-label="-" className="grid h-full w-8 place-items-center text-muted hover:text-fg disabled:opacity-30" disabled={value <= min} onClick={() => onChange(clamp(value - 1))}>
        <Minus className="size-3.5" />
      </button>
      <input
        dir="ltr" aria-label={ariaLabel} inputMode="numeric"
        className="tabular h-full w-10 bg-transparent text-center text-sm focus:outline-none"
        value={value}
        onChange={(e) => onChange(clamp(parseInt(e.target.value.replace(/[^\d]/g, "") || "0", 10)))}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") { e.preventDefault(); onChange(clamp(value + 1)); }
          if (e.key === "ArrowDown") { e.preventDefault(); onChange(clamp(value - 1)); }
        }}
      />
      <button type="button" aria-label="+" className="grid h-full w-8 place-items-center text-muted hover:text-fg disabled:opacity-30" disabled={value >= max} onClick={() => onChange(clamp(value + 1))}>
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd dir="ltr" className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-surface-2 px-1 font-sans text-[10.5px] font-medium text-muted", className)}>{children}</kbd>;
}
