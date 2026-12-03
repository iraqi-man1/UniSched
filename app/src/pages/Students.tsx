import { useEffect, useState } from "react";
import { CalendarRange, Check, Dices, GraduationCap, Plus, Save, Sparkles, Trash2, TriangleAlert, Wand2, X } from "lucide-react";
import { api } from "../lib/engine";
import { useI18n } from "../lib/i18n";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn, num } from "../lib/utils";
import { dayLabel, hoursText, today } from "../lib/dates";
import { navigate } from "../lib/router";
import type { Cohort, MixRule, Plan, PlanHall, PlanInput, SeatingRules, SeatMode, TimetableDay, TimetableEntry } from "../lib/types";
import { Card, CardHeader, Page, PageHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Segmented, Switch } from "../components/ui/controls";
import { useConfirm } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { DateField } from "../components/ui/date";
import { Select } from "../components/ui/select";
import { EmptyState, Skeleton } from "../components/ui/misc";
import { useToast } from "../components/ui/toast";
import { HallPicker } from "../components/HallPicker";
import { TimeInput } from "../components/SessionBar";
import { SEAT_COLORS, SeatMap } from "../components/SeatPlan";
import { TimetableCard } from "../components/Timetable";

const ORDINALS = {
  ar: ["الأولى", "الثانية", "الثالثة", "الرابعة", "الخامسة", "السادسة"],
  en: ["First", "Second", "Third", "Fourth", "Fifth", "Sixth"],
};

interface Dept { key: number; name: string; stages: { key: number; stage: string; students: number }[] }
let seq = 1;
const toDepts = (list: Cohort[]): Dept[] => {
  const out: Dept[] = [];
  for (const c of list) {
    let d = out.find((x) => x.name === c.department);
    if (!d) out.push(d = { key: seq++, name: c.department, stages: [] });
    d.stages.push({ key: seq++, stage: c.stage, students: c.students });
  }
  return out;
};
const toCohorts = (ds: Dept[]): Cohort[] =>
  ds.flatMap((d) => d.stages.filter((s) => s.stage.trim() || d.name.trim()).map((s) => ({ department: d.name.trim(), stage: s.stage.trim(), students: s.students })));
export const groupName = (c: { department?: string; specialty?: string; stage: string }) =>
  [c.department ?? c.specialty, c.stage].filter(Boolean).join(" — ");

type Tab = "list" | "timetable" | "seating";
export default function StudentsPage({ id }: { id?: string }) {
  const { t } = useI18n();
  const saved = useAsync(() => api.students.list());
  useDataChanged(() => saved.reload());
  const tab: Tab = id === "timetable" || id === "seating" ? id : "list";
  return (
    <Page>
      <PageHeader title={t("page.students")} subtitle={t("stu.subtitle")} actions={
        <Segmented<Tab> value={tab} onChange={(v) => navigate("students", v === "list" ? undefined : v)}
          options={[{ value: "list", label: t("stu.title"), icon: <GraduationCap /> }, { value: "timetable", label: t("tt.title"), icon: <CalendarRange /> },
            { value: "seating", label: t("plan.seatingTab"), icon: <Wand2 /> }]} />
      } />
      {tab === "list" && <div className="max-w-3xl"><StudentsCard list={saved.data ?? null} onSaved={saved.reload} /></div>}
      {tab === "timetable" && <TimetableCard cohorts={saved.data ?? null} />}
      {tab === "seating" && <Planner cohorts={saved.data ?? null} />}
    </Page>
  );
}

// ---- the students list ---------------------------------------------------------------
function StudentsCard({ list, onSaved }: { list: Cohort[] | null; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [depts, setDepts] = useState<Dept[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (list && !depts) setDepts(toDepts(list)); }, [list, depts]);
  const dirty = !!list && !!depts && JSON.stringify(toCohorts(depts)) !== JSON.stringify(list.map(({ department, stage, students }) => ({ department, stage, students })));
  const ords = ORDINALS[lang === "en" ? "en" : "ar"];

  const edit = (key: number, f: (d: Dept) => Dept) => setDepts((ds) => ds!.map((d) => (d.key === key ? f(d) : d)));
  const addDept = () => setDepts((ds) => [...ds!, { key: seq++, name: "", stages: ords.slice(0, 4).map((s) => ({ key: seq++, stage: s, students: 0 })) }]);
  const addStage = (d: Dept) => edit(d.key, (x) => ({ ...x, stages: [...x.stages, { key: seq++, stage: ords.find((o) => !x.stages.some((s) => s.stage === o)) ?? "", students: 0 }] }));
  const save = async () => {
    setBusy(true);
    try {
      const out = await api.students.save(toCohorts(depts!));
      setDepts(toDepts(out));
      onSaved();
      toast.success(t("stu.saved"));
    } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };
  const total = depts?.reduce((n, d) => n + d.stages.reduce((m, s) => m + (s.students || 0), 0), 0) ?? 0;

  return (
    <Card className="u-rise h-fit overflow-hidden">
      <CardHeader icon={<GraduationCap />} title={t("stu.title")} description={t("stu.hint")} actions={<>
        {dirty && <Badge tone="warning">{t("stu.unsaved")}</Badge>}
        <Button size="sm" variant={dirty ? "primary" : "subtle"} disabled={!dirty || busy} onClick={save}><Save />{t("save")}</Button>
      </>} />
      {!depts ? <div className="grid gap-2 p-4"><Skeleton className="h-24" /><Skeleton className="h-24" /></div> : (
        <div className="grid gap-3 p-4">
          {!depts.length && <EmptyState icon={<GraduationCap />} title={t("stu.empty")} body={t("stu.emptyBody")} className="py-8" />}
          {depts.map((d) => (
            <div key={d.key} className="u-rise rounded-lg border border-border bg-surface-2/40 p-3">
              <div className="flex items-center gap-2">
                <Input value={d.name} placeholder={t("stu.deptPh")} className="h-9 flex-1 font-semibold"
                  onChange={(e) => { const name = e.target.value; edit(d.key, (x) => ({ ...x, name })); }} />
                <span className="shrink-0 text-xs text-muted">{t("stu.total", { n: num(d.stages.reduce((m, s) => m + (s.students || 0), 0)) })}</span>
                <Button size="icon" variant="ghost" title={t("stu.removeDept")} aria-label={t("stu.removeDept")}
                  onClick={() => setDepts((ds) => ds!.filter((x) => x.key !== d.key))}><Trash2 /></Button>
              </div>
              <div className="mt-2 grid gap-1.5">
                {d.stages.map((s) => (
                  <div key={s.key} className="flex items-center gap-2">
                    <Input value={s.stage} placeholder={t("stu.stage")} aria-label={t("stu.stage")} className="h-8 flex-1"
                      onChange={(e) => { const stage = e.target.value; edit(d.key, (x) => ({ ...x, stages: x.stages.map((y) => (y.key === s.key ? { ...y, stage } : y)) })); }} />
                    <Input type="number" min={0} value={s.students || ""} placeholder="0" aria-label={t("stu.students")} className="h-8 w-24 text-center tabular"
                      onChange={(e) => { const students = Math.max(0, Math.min(100000, Number(e.target.value) || 0)); edit(d.key, (x) => ({ ...x, stages: x.stages.map((y) => (y.key === s.key ? { ...y, students } : y)) })); }} />
                    <button className="u-press grid size-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-danger [&_svg]:size-3.5"
                      title={t("stu.removeStage")} aria-label={t("stu.removeStage")}
                      onClick={() => edit(d.key, (x) => ({ ...x, stages: x.stages.filter((y) => y.key !== s.key) }))}><X /></button>
                  </div>
                ))}
                <button onClick={() => addStage(d)} className="u-press inline-flex w-fit items-center gap-1 rounded-md px-2 py-1 text-[12.5px] font-medium text-accent hover:bg-accent-soft [&_svg]:size-3.5">
                  <Plus />{t("stu.addStage")}
                </button>
              </div>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2">
            <Button size="sm" variant="subtle" onClick={addDept}><Plus />{t("stu.addDept")}</Button>
            {!!total && <span className="text-[13px] font-semibold">{t("stu.total", { n: num(total) })}</span>}
          </div>
        </div>
      )}
    </Card>
  );
}

// ---- the planner ---------------------------------------------------------------------
interface Saved { source?: "timetable" | "manual"; day: string; shifts: { start_time: string; end_time: string }[]; hall_ids: number[]; options: Partial<SeatingRules> }
const KEY = "unisched.planner";
const load = (): Saved => {
  try { const s = JSON.parse(localStorage.getItem(KEY) || "null"); if (s?.shifts?.length) return s; } catch { /* default */ }
  return { day: today(), shifts: [{ start_time: "08:30", end_time: "10:30" }], hall_ids: [], options: {} };
};

function Planner({ cohorts }: { cohorts: Cohort[] | null }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const halls = useAsync(() => api.halls.list());
  const general = useAsync(() => api.seating.rules());
  const days = useAsync(() => api.timetable.days());
  useDataChanged(() => { halls.reload(); days.reload(); });
  const [s, setS] = useState<Saved>(load);
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(s)); }, [s]);
  const [off, setOff] = useState<Set<string>>(new Set());      // groups not sitting this exam
  const [pin, setPin] = useState<Record<string, number>>({});   // group -> shift
  const [hallRules, setHallRules] = useState<Record<number, MixRule>>({});
  const [plan, setPlan] = useState<Plan | null>(null);
  const [seed, setSeed] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const opts: SeatingRules = { ...(general.data ?? { mix: "auto", side: true, front: true, same_stage: false, mode: "seat" }), ...s.options };
  const keyOf = (c: Cohort) => `${c.department}\u0000${c.stage}`;
  const chosen = (cohorts ?? []).filter((c) => c.students > 0 && !off.has(keyOf(c)));

  const fromTable = (s.source ?? "timetable") === "timetable";
  const tday = days.data?.find((d) => d.day === s.day) ?? null;
  const dayInput = (random: boolean, sd: number | undefined) => ({
    day: s.day, hall_ids: s.hall_ids.length ? s.hall_ids : null, options: { ...opts, random }, hall_rules: hallRules, seed: sd,
  });
  const input = (random = seed !== undefined, sd = seed): PlanInput => ({
    groups: chosen.map((c) => ({ department: c.department, stage: c.stage, students: c.students, shift: pin[keyOf(c)] ?? null })),
    shifts: s.shifts, hall_ids: s.hall_ids.length ? s.hall_ids : null, options: { ...opts, random }, hall_rules: hallRules, seed: sd,
  });
  const run = async (random = false) => {
    if (fromTable) {
      if (!tday) { toast.info(t("tt.pickDay")); return; }
      const sd = random ? Math.floor(Math.random() * 1e9) : seed;
      setBusy(true);
      try { setPlan(await api.planner.previewDay(dayInput(random || seed !== undefined, sd))); if (random) setSeed(sd); } catch (e) { toast.fail(e); } finally { setBusy(false); }
      return;
    }
    if (!chosen.length) { toast.info(t("plan.pick")); return; }
    if (s.shifts.length > 1 && s.shifts.some((x) => !x.start_time || !x.end_time)) { toast.info(t("plan.needTimes")); return; }
    const sd = random ? Math.floor(Math.random() * 1e9) : seed;
    setBusy(true);
    try { setPlan(await api.planner.preview(input(random || seed !== undefined, sd))); if (random) setSeed(sd); } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };
  // the seating follows every change of the inputs once it has been worked out
  const sig = JSON.stringify([chosen.map(keyOf), pin, s, hallRules, cohorts, tday]);
  useEffect(() => { if (plan) void run(); }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    if (!plan) return;
    if (!s.day) { toast.info(t("plan.needDay")); return; }
    if (!fromTable && s.shifts.some((x) => !x.start_time || !x.end_time)) { toast.info(t("plan.needTimes")); return; }
    if (!(await confirm({ title: t("plan.apply"), body: t("plan.applyBody", { day: dayLabel(s.day, lang) }), confirm: t("plan.apply") }))) return;
    setBusy(true);
    try {
      const r = fromTable ? await api.planner.applyDay(dayInput(seed !== undefined, seed)) : await api.planner.apply({ ...input(), day: s.day });
      dataChanged();
      toast.success(t("plan.applied", { n: r.planned.length }), { label: t("plan.goDist"), run: () => navigate("distribution") });
    } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };
  const setOpt = (o: Partial<SeatingRules>) => setS((x) => ({ ...x, options: { ...x.options, ...o } }));
  const setShift = (i: number, o: Partial<Saved["shifts"][number]>) => setS((x) => ({ ...x, shifts: x.shifts.map((y, j) => (j === i ? { ...y, ...o } : y)) }));
  const addShift = () => setS((x) => {
    const last = x.shifts[x.shifts.length - 1];
    const add = (t: string, m: number) => { if (!t) return ""; const v = Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) + m; return v >= 24 * 60 ? "" : `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`; };
    const len = last.start_time && last.end_time ? Number(last.end_time.slice(0, 2)) * 60 + Number(last.end_time.slice(3)) - Number(last.start_time.slice(0, 2)) * 60 - Number(last.start_time.slice(3)) : 120;
    const start = add(last.end_time, 30);
    return { ...x, shifts: [...x.shifts, { start_time: start, end_time: add(start, len) }] };
  });
  const mixOptions = [{ value: "allow" as const, label: t("mix.allow") }, { value: "forbid" as const, label: t("mix.forbid") }, { value: "auto" as const, label: t("mix.auto") }];

  return (
    <Card className="u-rise h-fit overflow-hidden">
      <CardHeader icon={<Wand2 />} title={t("plan.title")} description={t("plan.hint")} actions={<>
        <Button size="sm" variant="ghost" disabled={busy || !plan} onClick={() => run(true)}><Dices />{t("plan.again")}</Button>
        <Button size="sm" variant={plan ? "subtle" : "primary"} disabled={busy} onClick={() => run(false)}><Sparkles />{t("plan.run")}</Button>
        <Button size="sm" variant="primary" disabled={busy || !plan || !plan.shifts.some((x) => x.halls.length)} onClick={apply}><Check />{t("plan.apply")}</Button>
      </>} />
      <div className="grid gap-5 p-4 lg:grid-cols-2">
        <section className="grid gap-1.5 lg:col-span-2">
          <span className="text-[13px] font-semibold">{t("tt.source")}</span>
          <Segmented size="sm" className="w-fit" value={s.source ?? "timetable"} onChange={(v) => { setPlan(null); setS((x) => ({ ...x, source: v })); }}
            options={[{ value: "timetable" as const, label: t("tt.fromTable") }, { value: "manual" as const, label: t("tt.manual") }]} />
          <span className="text-xs text-muted">{t(fromTable ? "tt.fromTableHint" : "tt.manualHint")}</span>
        </section>
        {fromTable ? <TableDay days={days.data ?? null} day={s.day} onDay={(day) => setS((x) => ({ ...x, day }))} plan={plan} /> : <>
        {/* who */}
        <section className="grid content-start gap-2">
          <h4 className="text-[13px] font-semibold">{t("plan.who")}</h4>
          {!cohorts ? <Skeleton className="h-20" /> : !cohorts.some((c) => c.students > 0) ? (
            <p className="rounded-md border border-dashed border-border-strong/70 p-3 text-center text-[12.5px] text-muted">{t("stu.emptyBody")}</p>
          ) : (
            <div className="grid gap-1">
              {cohorts.filter((c) => c.students > 0).map((c) => {
                const k = keyOf(c), on = !off.has(k);
                const gi = plan?.groups.findIndex((g) => g.specialty === c.department && g.stage === c.stage) ?? -1;
                return (
                  <div key={k} className={cn("flex items-center gap-2 rounded-md border border-border px-2 py-1", !on && "opacity-50")}>
                    <button className="flex flex-1 items-center gap-2 text-start text-[13px]" onClick={() => setOff((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; })}>
                      <span className={cn("grid size-4 place-items-center rounded border [&_svg]:size-3", on ? "border-brand bg-brand text-brand-fg" : "border-border-strong")}>{on && <Check />}</span>
                      {gi >= 0 && on && <span className="size-3 rounded-sm" style={{ background: SEAT_COLORS[gi % SEAT_COLORS.length] }} />}
                      <span className="flex-1 truncate">{groupName(c) || t("stu.noDept")}</span>
                      <span className="text-xs text-muted tabular">{num(c.students)}</span>
                    </button>
                    {s.shifts.length > 1 && on && (
                      <Select size="sm" className="w-28" ariaLabel={t("plan.shifts")} value={pin[k] ?? -1}
                        onChange={(v) => setPin((p) => { const n = { ...p }; if (v === -1) delete n[k]; else n[k] = v; return n; })}
                        options={[{ value: -1, label: t("plan.anyShift") }, ...s.shifts.map((_, i) => ({ value: i, label: t("plan.shift", { n: i + 1 }) }))]} />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* when */}
        <section className="grid content-start gap-2">
          <h4 className="text-[13px] font-semibold">{t("plan.day")}</h4>
          <DateField value={s.day} onChange={(day) => setS((x) => ({ ...x, day }))} />
          <h4 className="mt-2 text-[13px] font-semibold">{t("plan.shifts")}</h4>
          {s.shifts.map((x, i) => (
            <div key={i} className="flex items-end gap-2">
              <span className="mb-2 w-16 shrink-0 text-[12.5px] font-semibold text-muted">{t("plan.shift", { n: i + 1 })}</span>
              <TimeInput label={t("ses.from")} value={x.start_time} onChange={(v) => setShift(i, { start_time: v })} lang={lang} />
              <TimeInput label={t("ses.to")} value={x.end_time} onChange={(v) => setShift(i, { end_time: v })} lang={lang} />
              {s.shifts.length > 1 && (
                <Button size="icon" variant="ghost" className="mb-0.5" aria-label={t("delete")}
                  onClick={() => { setS((o) => ({ ...o, shifts: o.shifts.filter((_, j) => j !== i) })); setPin({}); }}><Trash2 /></Button>
              )}
            </div>
          ))}
          {s.shifts.length < 8 && <Button size="sm" variant="subtle" className="w-fit" onClick={addShift}><Plus />{t("plan.addShift")}</Button>}
        </section>
        </>}

        {/* rules */}
        <section className="grid content-start gap-3 lg:col-span-2">
          <h4 className="text-[13px] font-semibold">{t("plan.rules")}</h4>
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium">{t("plan.mode")}</span>
            <Segmented<SeatMode> size="sm" className="w-fit" value={opts.mode} onChange={(v) => setOpt({ mode: v })}
              options={[{ value: "seat", label: t("plan.modeSeat") }, { value: "row", label: t("plan.modeRow") }]} />
            <span className="text-xs text-muted">{t(opts.mode === "row" ? "plan.modeRowHint" : "plan.modeSeatHint")}</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Switch checked={opts.side} onChange={(v) => setOpt({ side: v })} label={t("plan.side")} />
            <Switch checked={opts.mode === "row" ? false : opts.front} disabled={opts.mode === "row"} onChange={(v) => setOpt({ front: v })} label={t("plan.behind")} />
            <Switch checked={opts.same_stage} onChange={(v) => setOpt({ same_stage: v })} label={t("plan.sameStage")} />
          </div>
          <div className="grid gap-1.5">
            <span className="text-[13px] font-medium">{t("plan.mix")}</span>
            <Segmented size="sm" className="w-fit" value={opts.mix} onChange={(v) => setOpt({ mix: v })} options={mixOptions} />
            <span className="text-xs text-muted">{t("plan.mixHint")}</span>
          </div>
        </section>

        {/* where */}
        <section className="grid content-start gap-2 lg:col-span-2">
          <h4 className="text-[13px] font-semibold">{t("plan.halls")}</h4>
          <HallPicker halls={halls.data ?? null} value={s.hall_ids} onChange={(hall_ids) => setS((x) => ({ ...x, hall_ids }))} />
        </section>
      </div>

      {plan && <PlanView plan={plan} hallRules={hallRules} setHallRules={setHallRules} mixOptions={mixOptions} />}
    </Card>
  );
}

/** A day of the timetable: pick the day, see its sittings (exams at overlapping hours sit together). */
function TableDay({ days, day, onDay, plan }: { days: TimetableDay[] | null; day: string; onDay: (d: string) => void; plan: Plan | null }) {
  const { t, lang } = useI18n();
  useEffect(() => { if (days?.length && !days.some((d) => d.day === day)) onDay(days[0].day); }, [days, day, onDay]);
  if (!days) return <Skeleton className="h-24 lg:col-span-2" />;
  if (!days.length) return (
    <p className="rounded-md border border-dashed border-border-strong/70 p-4 text-center text-[13px] text-muted lg:col-span-2">
      {t("tt.emptyBody")} <button className="font-semibold text-accent hover:underline" onClick={() => navigate("students", "timetable")}>{t("tt.title")}</button>
    </p>
  );
  const cur = days.find((d) => d.day === day);
  const color = (e: TimetableEntry) => {
    const gi = plan?.groups.findIndex((g) => g.specialty === e.department && g.stage === e.stage && (g.subject ?? "") === e.subject) ?? -1;
    return gi >= 0 ? SEAT_COLORS[gi % SEAT_COLORS.length] : undefined;
  };
  return (
    <section className="grid content-start gap-3 lg:col-span-2">
      <h4 className="text-[13px] font-semibold">{t("plan.day")}</h4>
      <div className="flex flex-wrap gap-1.5">
        {days.map((d) => (
          <button key={d.day} onClick={() => onDay(d.day)}
            className={cn("u-press rounded-md border px-2.5 py-1 text-[12.5px]", d.day === day ? "border-brand bg-brand text-brand-fg" : "border-border hover:bg-surface-2")}>
            {dayLabel(d.day, lang)} <span className="opacity-70">· {d.blocks.reduce((n, b) => n + b.exams.length, 0)}</span>
          </button>
        ))}
      </div>
      {cur && <div className="grid gap-2 md:grid-cols-2">
        {cur.blocks.map((b, i) => (
          <div key={i} className="rounded-lg border border-border p-3">
            <div className="mb-1.5 flex items-baseline gap-2">
              <span className="text-[13px] font-semibold">{t("tt.sitting", { n: i + 1 })}</span>
              <span className="text-xs text-muted">{hoursText(b, lang)} · {t("stu.total", { n: num(b.students) })}</span>
            </div>
            {b.exams.map((e) => (
              <div key={e.id} className="flex items-center gap-2 py-0.5 text-[12.5px]">
                <span className="size-2.5 shrink-0 rounded-sm" style={{ background: color(e) ?? "var(--border-strong)" }} />
                <span className="flex-1 truncate">{groupName(e)}{e.subject && <span className="text-muted"> · {e.subject}</span>}</span>
                <span className="text-muted">{hoursText(e, lang)}</span>
                <span className={cn("w-10 text-end tabular", !e.students && "text-danger")}>{num(e.students)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>}
    </section>
  );
}

function PlanView({ plan, hallRules, setHallRules, mixOptions }: {
  plan: Plan; hallRules: Record<number, MixRule>; setHallRules: (f: (r: Record<number, MixRule>) => Record<number, MixRule>) => void;
  mixOptions: { value: MixRule; label: string }[];
}) {
  const { t, lang } = useI18n();
  return (
    <div className="grid gap-4 border-t border-border bg-surface-2/30 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="neutral">{t("stu.total", { n: num(plan.students) })}</Badge>
        <Badge tone="neutral">{t("plan.seats", { n: num(plan.seats) })}</Badge>
        {plan.unplaced ? <Badge tone="danger"><TriangleAlert className="size-3.5" />{t("plan.unplaced", { n: num(plan.unplaced) })}</Badge>
          : <Badge tone="success"><Check className="size-3.5" />{t("plan.allSeated")}</Badge>}
        {!!plan.clashes && <Badge tone="warning">{t("plan.clashes", { n: num(plan.clashes) })}</Badge>}
        <div className="ms-auto flex flex-wrap gap-1.5">
          {plan.groups.map((g, i) => (
            <span key={i} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-0.5 text-xs">
              <span className="grid size-4 place-items-center rounded-sm text-[10px] font-bold text-[#1d2430]" style={{ background: SEAT_COLORS[i % SEAT_COLORS.length] }}>{i + 1}</span>
              {groupName(g)}{g.subject && <span className="text-muted">· {g.subject}</span>}
            </span>
          ))}
        </div>
      </div>
      {!!plan.unplaced && <p className="text-[12.5px] text-danger">{t("plan.unplacedHint")}</p>}
      {plan.shifts.map((sh, i) => (
        <div key={i} className="grid gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h4 className="font-kufi text-[15px] font-bold">{t("plan.shift", { n: i + 1 })}</h4>
            <span className="text-[13px] text-muted">{hoursText(sh, lang)}</span>
            <span className="text-[13px] text-muted">· {t("stu.total", { n: num(sh.students) })} · {t("plan.hallsUsed", { n: sh.halls.length })}</span>
            {Object.keys(sh.unplaced).length > 0 && <Badge tone="danger">{t("plan.unplaced", { n: num(Object.values(sh.unplaced).reduce((a, b) => a + b, 0)) })}</Badge>}
          </div>
          {!sh.halls.length ? <p className="text-[12.5px] text-muted">{t("plan.noStudents")}</p> : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {sh.halls.map((h) => <HallSeats key={h.id} h={h} rule={hallRules[h.id] ?? h.rule}
                onRule={(r) => setHallRules((x) => ({ ...x, [h.id]: r }))} mixOptions={mixOptions} />)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function HallSeats({ h, rule, onRule, mixOptions }: { h: PlanHall; rule: MixRule; onRule: (r: MixRule) => void; mixOptions: { value: MixRule; label: string }[] }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-2 rounded-lg border border-border bg-surface p-3">
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate text-[13.5px] font-semibold">{h.name}</span>
        <span className="text-xs text-muted tabular">{num(h.students)}/{num(h.capacity)}</span>
        {h.mixed && <Badge tone="accent">{t("plan.mixed")}</Badge>}
        {!!h.clashes && <Badge tone="warning">{num(h.clashes)}</Badge>}
      </div>
      <SeatMap grid={h.grid} />
      <div className="flex items-center gap-2 text-[11.5px] text-muted">
        <span className="flex-1">{t("halls.mixStages")}</span>
        <Select size="sm" className="w-28" ariaLabel={t("halls.mixStages")} value={rule} onChange={onRule} options={mixOptions} />
      </div>
    </div>
  );
}

