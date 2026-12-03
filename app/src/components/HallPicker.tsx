import { Check, DoorOpen } from "lucide-react";
import { useI18n, floorLabel } from "../lib/i18n";
import { cn } from "../lib/utils";
import type { Hall } from "../lib/types";
import { Skeleton } from "./ui/misc";

/** Which halls a session uses: click a hall to take it in or out. `value` empty = every hall. */
export function HallPicker({ halls, value, onChange }: { halls: Hall[] | null; value: number[]; onChange: (ids: number[]) => void }) {
  const { t } = useI18n();
  if (!halls) return <div className="grid grid-cols-2 gap-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>;
  const on = halls.filter((h) => h.active && h.location_active);
  const all = !value.length;
  const picked = new Set(all ? on.map((h) => h.id) : value);
  const set = (ids: number[]) => onChange(ids.length === on.length ? [] : ids);
  const toggle = (id: number) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id); else next.add(id);
    set(on.filter((h) => next.has(h.id)).map((h) => h.id));
  };
  const groups: { name: string; halls: Hall[] }[] = [];
  for (const h of halls) {
    const name = h.location_name ?? "";
    let g = groups.find((x) => x.name === name);
    if (!g) groups.push(g = { name, halls: [] });
    g.halls.push(h);
  }
  const chosen = on.filter((h) => picked.has(h.id));
  const places = chosen.reduce((n, h) => n + h.proctors_needed, 0);

  if (!halls.length) return <p className="rounded-md border border-dashed border-border-strong/70 p-4 text-center text-[12.5px] text-muted">{t("ses.noHalls")}</p>;
  return (
    <div className="grid gap-2.5">
      <div className="flex items-center gap-2 text-[12px]">
        <span className="text-muted">{all ? t("ses.allHalls") : t("ses.hallsPicked", { n: chosen.length, of: on.length })} · {t("ses.places", { n: places })}</span>
        <span className="ms-auto flex gap-1">
          <button type="button" onClick={() => onChange([])} className={cn("rounded px-2 py-1 hover:bg-surface-2", all ? "font-semibold text-accent-strong dark:text-accent" : "text-muted")}>{t("ses.pickAll")}</button>
          <button type="button" onClick={() => onChange([-1])} className="rounded px-2 py-1 text-muted hover:bg-surface-2">{t("ses.pickNone")}</button>
        </span>
      </div>
      <div className="grid max-h-[38vh] gap-3 overflow-auto pe-1">
        {groups.map((g) => (
          <div key={g.name} className="grid gap-1.5">
            {g.name && <div className="text-[11.5px] font-medium text-muted">{g.name}</div>}
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {g.halls.map((h) => {
                const off = !h.active || !h.location_active;
                const sel = !off && picked.has(h.id);
                return (
                  <button key={h.id} type="button" disabled={off} onClick={() => toggle(h.id)} aria-pressed={sel}
                    title={off ? (h.active ? t("halls.locationOff") : t("halls.inactive")) : undefined}
                    className={cn("u-press flex items-center gap-2 rounded-md border px-2.5 py-2 text-start transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                      sel ? "border-brand bg-accent-soft" : "border-border hover:bg-surface-2")}>
                    <span className={cn("grid size-4 shrink-0 place-items-center rounded border", sel ? "border-brand bg-brand text-brand-fg" : "border-border-strong")}>
                      {sel && <Check className="size-3" strokeWidth={3} />}
                    </span>
                    <span className="grid min-w-0 leading-tight">
                      <span className="truncate text-[13px] font-medium">{h.name}</span>
                      <span className="truncate text-[11px] text-muted">{floorLabel(t, h.floor)} · {t("ses.places", { n: h.proctors_needed })}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export const HallsIcon = DoorOpen;
