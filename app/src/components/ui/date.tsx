import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils";
import { useI18n } from "../../lib/i18n";
import { dayLabel, isoDay, monthName, parseDay, today, weekdayShort } from "../../lib/dates";

/** A custom date field: a button with the chosen day that opens a month calendar right under it
 *  (inline, so it also works inside dialogs). The week starts on Saturday, as in Iraq. */
export function DateField({ value, onChange, className }: { value: string; onChange: (iso: string) => void; className?: string }) {
  const { lang, dir } = useI18n();
  const [open, setOpen] = useState(false);
  const start = parseDay(value) ?? new Date();
  const [month, setMonth] = useState(() => new Date(start.getFullYear(), start.getMonth(), 1));
  const first = (month.getDay() + 1) % 7; // columns from Saturday
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (string | null)[] = [...Array(first).fill(null),
    ...Array.from({ length: days }, (_, i) => isoDay(new Date(month.getFullYear(), month.getMonth(), i + 1)))];
  const now = today();
  const Prev = dir === "rtl" ? ChevronRight : ChevronLeft;
  const Next = dir === "rtl" ? ChevronLeft : ChevronRight;
  const shift = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  return (
    <div className={cn("grid gap-2", className)}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="u-press flex h-9 w-full items-center gap-2 rounded-md border border-border-strong/80 bg-surface px-3 text-start text-sm hover:bg-surface-2">
        <CalendarDays className="size-4 text-muted" />
        <span className={cn("flex-1", !value && "text-muted")}>{value ? dayLabel(value, lang, true) : "—"}</span>
      </button>
      {open && (
        <div className="u-menu rounded-lg border border-border bg-surface p-2.5 shadow-sm">
          <div className="mb-2 flex items-center gap-1">
            <button type="button" aria-label="-" onClick={() => shift(-1)} className="u-press grid size-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><Prev className="size-4" /></button>
            <span className="flex-1 text-center text-[13px] font-semibold">{monthName(month.getMonth(), lang)} {month.getFullYear()}</span>
            <button type="button" aria-label="+" onClick={() => shift(1)} className="u-press grid size-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><Next className="size-4" /></button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {[6, 0, 1, 2, 3, 4, 5].map((d) => <span key={d} className="pb-1 text-[11px] text-muted">{weekdayShort(d, lang)}</span>)}
            {cells.map((c, i) => c ? (
              <button key={c} type="button" onClick={() => { onChange(c); setOpen(false); }}
                className={cn("u-press tabular grid h-8 place-items-center rounded-md text-[13px] hover:bg-surface-2",
                  c === value && "bg-brand text-brand-fg hover:bg-brand-hover", c === now && c !== value && "font-bold text-accent-strong dark:text-accent")}>
                {Number(c.slice(8))}
              </button>
            ) : <span key={`e${i}`} />)}
          </div>
        </div>
      )}
    </div>
  );
}
