import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";

/** Group colours, the same as on the printed door cards. */
export const SEAT_COLORS = ["#cfe3f7", "#f9dcc4", "#d4edd0", "#eadcf5", "#f7e7a8", "#f5d0d8", "#cdeee9", "#e3e3e3"];
/** A hall seen from above: the front on top, rows side by side, seats front to back. */
export function SeatMap({ grid, className }: { grid: (number | null)[][]; className?: string }) {
  const { t } = useI18n();
  const deep = Math.max(1, ...grid.map((r) => r.length));
  return (
    <div className={cn("grid gap-1.5", className)}>
      <div className="rounded bg-[#171b22] py-0.5 text-center text-[10.5px] font-semibold text-white">{t("plan.front")}</div>
      <div className="flex justify-center gap-1 overflow-x-auto">
        {grid.map((row, r) => (
          <div key={r} className={cn("grid content-start gap-0.5", !row.length && "w-2")} style={{ gridTemplateRows: `repeat(${deep}, 1fr)` }}>
            {row.map((g, s) => (
              <span key={s} className="grid size-[18px] place-items-center rounded-[3px] text-[9.5px] font-bold text-[#1d2430]"
                style={{ background: g === null ? "var(--surface-2)" : SEAT_COLORS[g % SEAT_COLORS.length] }}>{g === null ? "" : g + 1}</span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

