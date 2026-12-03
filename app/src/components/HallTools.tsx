import { useEffect, useMemo, useState } from "react";
import { ArrowDown, Plus, Scissors, Users, X } from "lucide-react";
import { api } from "../lib/engine";
import { errorText, useI18n } from "../lib/i18n";
import { dataChanged } from "../lib/useAsync";
import { cn } from "../lib/utils";
import type { Hall, ProctorRule, ProctorTier } from "../lib/types";
import { Button } from "./ui/button";
import { Checkbox, NumberField, Segmented, Switch } from "./ui/controls";
import { Dialog } from "./ui/dialog";
import { Field, Input } from "./ui/input";
import { useToast } from "./ui/toast";

const seatsOf = (h: Pick<Hall, "rows">) => h.rows.reduce((n, r) => n + r.seats, 0);

/** Invigilators for a hall of `seats` students; null for a hall with no seats yet (as the engine does). */
export function neededFor(rule: ProctorRule | null | undefined, seats: number): number | null {
  if (!rule?.enabled || seats <= 0 || !rule.tiers.length) return null;
  const tiers = [...rule.tiers].sort((a, b) => a.from - b.from);
  let n = tiers[0].n;
  for (const t of tiers) if (seats >= t.from) n = t.n;
  return n;
}

/* ------------------------------------------------------------ the rule */

/** "From 61 students: 3 invigilators" — steps that set every hall's count from its students. */
export function ProctorRuleDialog({ open, halls, onClose }: { open: boolean; halls: Hall[]; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [rule, setRule] = useState<ProctorRule | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setRule(null); setAll(false); api.halls.proctorRule().then((r) => setRule({ ...r, enabled: true })); } }, [open]);

  const tiers = rule?.tiers ?? [];
  const setTier = (i: number, p: Partial<ProctorTier>) => rule && setRule({ ...rule, tiers: tiers.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const sorted = [...tiers].sort((a, b) => a.from - b.from);
  const dupes = new Set(tiers.map((x) => x.from)).size !== tiers.length;

  // what saving would do, hall by hall
  const preview = useMemo(() => halls.map((h) => {
    const follows = h.proctors_auto || all;
    const n = follows ? neededFor(rule, seatsOf(h)) : null;
    return { h, n: n ?? h.proctors_needed, changes: n !== null && n !== h.proctors_needed,
      freed: n !== null ? h.proctors.filter((p) => p.slot > n).length : 0, manual: !follows };
  }), [halls, rule, all]);
  const changing = preview.filter((x) => x.changes);
  const freed = preview.reduce((n, x) => n + x.freed, 0);
  const manual = halls.filter((h) => !h.proctors_auto).length;

  const save = async (enabled: boolean) => {
    if (!rule) return;
    setBusy(true);
    try {
      const r = await api.halls.setProctorRule({ enabled, tiers: sorted, reset_manual: enabled && all });
      dataChanged();
      toast.success(enabled ? t("prule.saved", { n: r.changed }) + (r.freed ? ` ${t("prule.freed", { n: r.freed })}` : "") : t("prule.off"));
      onClose();
    } catch (e) { toast.error(errorText(t, e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} wide title={t("prule.title")} description={t("prule.body")}
      footer={<>
        <Button onClick={() => save(false)} disabled={busy} className="me-auto">{t("prule.turnOff")}</Button>
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button variant="primary" loading={busy} disabled={!rule || !tiers.length || dupes} onClick={() => save(true)}>{t("prule.apply")}</Button>
      </>}>
      {!rule ? null : (
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,17rem)]">
          <div className="grid content-start gap-2">
            {tiers.map((x, i) => (
              <div key={i} className="flex items-center gap-2 rounded-lg border border-border p-2.5 text-[13px]">
                <span className="text-muted">{t("prule.from")}</span>
                <NumberField value={x.from} onChange={(v) => setTier(i, { from: v })} min={1} max={5000} ariaLabel={t("prule.students")} />
                <span className="text-muted">{t("prule.studentsUp")}</span>
                <ArrowDown className="size-4 -rotate-90 text-muted rtl:rotate-90" />
                <NumberField value={x.n} onChange={(v) => setTier(i, { n: v })} min={0} max={12} ariaLabel={t("prule.proctors")} />
                <span className="text-muted">{t("prule.proctors")}</span>
                <Button size="iconSm" variant="ghost" className="ms-auto" aria-label={t("delete")} disabled={tiers.length < 2}
                  onClick={() => setRule({ ...rule, tiers: tiers.filter((_, j) => j !== i) })}><X /></Button>
              </div>
            ))}
            {dupes && <p className="text-[12px] text-danger">{t("prule.dupes")}</p>}
            <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => {
              const last = sorted[sorted.length - 1];
              setRule({ ...rule, tiers: [...tiers, { from: (last?.from ?? 0) + 50, n: Math.min(12, (last?.n ?? 1) + 1) }] });
            }}><Plus />{t("prule.addStep")}</Button>
            <p className="text-[12px] text-muted">{t("prule.hint", { n: sorted[0]?.n ?? 0, from: sorted[0]?.from ?? 1 })}</p>
            {manual > 0 && <Checkbox className="mt-1 rounded-md border border-border px-3 py-2.5" checked={all} onChange={setAll}
              label={<span className="grid gap-0.5"><span>{t("prule.includeManual")}</span><span className="text-[12px] font-normal text-muted">{t("prule.manualN", { n: manual })}</span></span>} />}
          </div>
          <div className="grid content-start gap-2 rounded-lg bg-surface-2/60 p-3">
            <div className="text-[12.5px] font-semibold">{changing.length ? t("prule.willChange", { n: changing.length }) : t("prule.noChange")}</div>
            {freed > 0 && <div className="text-[12px] text-warning">{t("prule.willFree", { n: freed })}</div>}
            <div className="grid max-h-72 gap-1 overflow-auto">
              {preview.map(({ h, n, changes, manual: m }) => (
                <div key={h.id} className={cn("flex items-center gap-2 rounded px-2 py-1 text-[12.5px]", changes && "bg-surface")}>
                  <span className="min-w-0 flex-1 truncate">{h.name}</span>
                  <span className="tabular text-[11px] text-muted">{t("prule.seatsN", { n: seatsOf(h) })}</span>
                  <span dir="ltr" className={cn("tabular w-12 text-end", changes ? "font-semibold" : "text-muted")}>
                    {changes ? `${h.proctors_needed}→${n}` : h.proctors_needed}{m ? "✎" : ""}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** The rule switch in the hall editor: follow the number of students, or a count set by hand. */
export function ProctorsAutoNote({ rule, seats, auto, onAuto }: { rule: ProctorRule | null; seats: number; auto: boolean; onAuto: (v: boolean) => void }) {
  const { t } = useI18n();
  if (!rule?.enabled) return null;
  const n = neededFor(rule, seats);
  return (
    <div className="mt-1.5 grid gap-1">
      <Switch size="sm" checked={auto} onChange={onAuto} label={t("prule.follow")} />
      {auto && n !== null && <span className="text-[11.5px] text-muted">{t("prule.forSeats", { seats, n })}</span>}
    </div>
  );
}

/* ------------------------------------------------------------ sectors */

const LETTERS = ["أ", "ب", "ج", "د", "هـ", "و", "ز", "ح"];
const SECTOR_HUES = ["#2e7d57", "#2b5fb3", "#c25e10", "#8a4fb8", "#b8326b", "#0f8a8a", "#8a6d12", "#4a5363"];

/** Even split of `rows` rows into `n` sectors, front to back. */
export const evenly = (rows: number, n: number) => Array.from({ length: n }, (_, i) => Math.floor(rows / n) + (i < rows % n ? 1 : 0));

/** "القطاع أ", "القطاع ب"… */
export const sectorName = (i: number, lang: string, word: string) => `${word} ${lang === "ar" ? LETTERS[i] : String.fromCharCode(65 + i)}`;

export function SplitDialog({ hall, rule, onClose, onDone }: { hall: Hall | null; rule: ProctorRule | null; onClose: () => void; onDone?: (ids: number[]) => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [count, setCount] = useState(2);
  const [names, setNames] = useState<string[]>([]);
  const [rows, setRows] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const total = hall?.rows.length ?? 0;
  const max = Math.min(6, Math.max(2, total));
  const label = (i: number) => sectorName(i, lang, t("sector.word"));

  const reset = (n: number) => { setCount(n); setNames(Array.from({ length: n }, (_, i) => label(i))); setRows(evenly(total, n)); };
  useEffect(() => { if (hall) reset(Math.min(2, max)); }, [hall]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!hall) return <Dialog open={false} onClose={onClose} title="" />;
  const sum = rows.reduce((a, b) => a + b, 0);
  const bad = sum !== total || rows.some((n) => n < 1) || names.some((x) => !x.trim()) || new Set(names.map((x) => x.trim())).size !== names.length;
  const allSeats = seatsOf(hall) || 1;
  let at = 0;
  const parts = rows.map((n, i) => {
    const chunk = hall.rows.slice(at, at + n);
    at += n;
    const seats = chunk.reduce((s, r) => s + r.seats, 0);
    const byRule = hall.proctors_auto ? neededFor(rule, seats) : null;
    const proctors = byRule ?? (hall.proctors_needed ? Math.max(1, Math.min(12, Math.round((hall.proctors_needed * seats) / allSeats))) : 0);
    return { i, seats, proctors, hue: SECTOR_HUES[i % SECTOR_HUES.length] };
  });
  // which sector each row falls in, for the strip
  const owner: number[] = [];
  rows.forEach((n, i) => { for (let k = 0; k < n; k++) owner.push(i); });

  const save = async () => {
    setBusy(true);
    try {
      const r = await api.halls.split(hall.id, names.map((name, i) => ({ name: name.trim(), rows: rows[i] })));
      dataChanged();
      toast.success(t("sector.done", { name: hall.name, n: r.ids.length }));
      onDone?.(r.ids);
      onClose();
    } catch (e) { toast.error(errorText(t, e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={!!hall} onClose={onClose} wide title={`${t("sector.split")}: ${hall.name}`} description={t("sector.body")}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} disabled={bad || total < 2} onClick={save}><Scissors />{t("sector.splitN", { n: count })}</Button></>}>
      {total < 2 ? <p className="text-[13px] text-muted">{t("sector.needRows")}</p> : (
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="grid content-start gap-4">
            <Field label={t("sector.count")}>
              <Segmented<string> className="w-full [&>button]:flex-1 [&>button]:justify-center" value={String(count)} onChange={(v) => reset(Number(v))}
                options={Array.from({ length: max - 1 }, (_, i) => ({ value: String(i + 2), label: String(i + 2) }))} />
            </Field>
            <div className="grid gap-2">
              {parts.map((p) => (
                <div key={p.i} className="grid grid-cols-[0.75rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg border border-border p-2.5" style={{ borderInlineStart: `4px solid ${p.hue}` }}>
                  <span className="size-3 rounded-sm" style={{ background: p.hue }} />
                  <Input value={names[p.i] ?? ""} aria-label={t("sector.name")} onChange={(e) => setNames(names.map((x, j) => (j === p.i ? e.target.value : x)))} className="h-8" />
                  <div className="flex items-center gap-2 text-[12px] text-muted">
                    <NumberField value={rows[p.i] ?? 1} min={1} max={total} ariaLabel={t("sector.rows")} className="h-8"
                      onChange={(v) => setRows(rows.map((x, j) => (j === p.i ? v : x)))} />
                    <span className="w-24">{t("sector.rowsSeats", { n: rows[p.i] ?? 0, s: p.seats })}</span>
                    <span className="inline-flex w-10 items-center gap-1 font-medium text-fg"><Users className="size-3.5 text-muted" />{p.proctors}</span>
                  </div>
                </div>
              ))}
            </div>
            <p className={cn("text-[12px]", sum !== total ? "text-danger" : "text-muted")}>{t("sector.sum", { n: sum, of: total })}</p>
            <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setRows(evenly(total, count))}>{t("sector.even")}</Button>
          </div>
          {/* the hall from the front, coloured by sector */}
          <div className="grid content-start gap-1 rounded-lg bg-surface-2/60 p-3">
            <div className="mb-1 rounded bg-fg/80 py-1 text-center text-[10.5px] text-bg">{t("halls.front")}</div>
            {hall.rows.map((r, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <span className="tabular w-4 text-[10px] text-muted">{i + 1}</span>
                <span className="h-3.5 flex-1 rounded-sm" style={{ background: SECTOR_HUES[(owner[i] ?? 0) % SECTOR_HUES.length], opacity: 0.85 }} />
                <span className="tabular w-5 text-end text-[10px] text-muted">{r.seats}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  );
}
