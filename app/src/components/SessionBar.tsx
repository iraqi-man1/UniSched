import { useEffect, useState } from "react";
import { Archive, CalendarDays, Copy, DoorOpen, Moon, Pencil, Plus, Sun, Trash2, X } from "lucide-react";
import { api } from "../lib/engine";
import { errorText, useI18n } from "../lib/i18n";
import { navigate } from "../lib/router";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn } from "../lib/utils";
import { addDays, dayLabel, dayShort, from12, hoursText, isEvening, periodKey, shiftHours, suggestHours, to12, today, weekday } from "../lib/dates";
import type { Assignment, Hall, Period, Session } from "../lib/types";
import { HallPicker } from "./HallPicker";
import { Card } from "./ui/card";
import { Button } from "./ui/button";
import { Checkbox, Segmented } from "./ui/controls";
import { Dialog, useConfirm } from "./ui/dialog";
import { DateField } from "./ui/date";
import { Field, Input } from "./ui/input";
import { useToast } from "./ui/toast";
import { useContextMenu } from "./ui/contextmenu";

export const PeriodIcon = ({ p, className }: { p: Period; className?: string }) =>
  p === "morning" ? <Sun className={cn("text-warning", className)} /> : <Moon className={cn("text-accent-strong dark:text-accent", className)} />;

/** "الأحد 6/12 · صباحي" */
export function useSessionLabel() {
  const { t, lang } = useI18n();
  return (s: Pick<Session, "day" | "period"> & Partial<Pick<Session, "start_time" | "end_time">>, long = false) =>
    [s.day ? (long ? dayLabel(s.day, lang) : `${weekday(s.day, lang)} ${dayShort(s.day)}`) : t("ses.noDay"), t(periodKey(s.period)),
      hoursText(s, lang)].filter(Boolean).join(" · ");
}

/** The exam's sessions as chips: the current one is highlighted, a click opens another. */
export function SessionBar({ className }: { className?: string }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const menu = useContextMenu();
  const st = useAsync(() => api.sessions.state());
  useDataChanged(() => st.reload());
  const [dialog, setDialog] = useState<{ edit?: Session; copy?: Session } | null>(null);
  const [hallsOf, setHallsOf] = useState<Session | null>(null);
  const label = useSessionLabel();
  const s = st.data;

  const open = async (id: number) => {
    try { await api.sessions.open(id); dataChanged(); } catch (e) { toast.fail(e); }
  };
  const remove = async (x: Session) => {
    if (!(await confirm({ title: t("ses.delete"), body: t("ses.deleteBody", { s: label(x, true) }), confirm: t("delete"), danger: true }))) return;
    try { await api.sessions.remove(x.id); dataChanged(); } catch (e) { toast.fail(e); }
  };

  return (
    <Card className={cn("u-rise flex items-stretch gap-0 overflow-hidden", className)}>
      <button onClick={() => navigate("exams")} title={t("ses.manage")}
        className="u-press flex shrink-0 items-center gap-2.5 border-e border-border px-4 py-2.5 text-start hover:bg-surface-2">
        <Archive className="size-4 text-muted" />
        <span className="grid leading-tight">
          <span className="text-[11px] text-muted">{t("ses.exam")}</span>
          <span className="max-w-44 truncate text-[13.5px] font-semibold">{s?.exam.name ?? "…"}</span>
        </span>
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-2 py-2">
        {(s?.sessions ?? []).map((x) => (
          <button key={x.id} onClick={() => !x.current && open(x.id)}
            onContextMenu={(e) => menu(e, [
              { label: t("ses.edit"), icon: <Pencil />, run: () => setDialog({ edit: x }) },
              { label: t("ses.hallsTitle"), icon: <DoorOpen />, run: () => setHallsOf(x) },
              { label: t("ses.copy"), icon: <Copy />, run: () => setDialog({ copy: x }) },
              { label: t("ses.delete"), icon: <Trash2 />, danger: true, disabled: (s?.sessions.length ?? 0) < 2, run: () => remove(x) },
            ])}
            className={cn("u-press flex shrink-0 items-center gap-2 rounded-md border px-3 py-1.5 text-start transition-colors",
              x.current ? "border-brand bg-accent-soft" : "border-transparent hover:bg-surface-2")}>
            <PeriodIcon p={x.period} className="size-4" />
            <span className="grid leading-tight">
              <span className={cn("text-[13px]", x.current ? "font-semibold" : "font-medium")}>{x.day ? `${weekday(x.day, lang)} ${dayShort(x.day)}` : t("ses.noDay")}</span>
              <span className="text-[11px] text-muted">
                {x.start_time ? <span className="tabular">{hoursText(x, lang)}</span> : t(periodKey(x.period))} · <span dir="ltr" className="tabular">{x.filled}/{x.needed}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-1 border-s border-border px-2">
        {s && <Button size="sm" variant="ghost" onClick={() => setHallsOf(s.session)} title={t("ses.hallsTitle")}><DoorOpen />{t("ses.halls")}</Button>}
        {s && <Button size="sm" variant="ghost" onClick={() => setDialog({ edit: s.session })} aria-label={t("ses.edit")} title={t("ses.edit")}><Pencil /></Button>}
        <Button size="sm" variant="subtle" onClick={() => setDialog({})}><Plus />{t("ses.add")}</Button>
      </div>
      <SessionDialog open={!!dialog} edit={dialog?.edit} copy={dialog?.copy} current={s?.session} onClose={() => setDialog(null)} />
      <SessionHallsDialog session={hallsOf} onClose={() => setHallsOf(null)} />
    </Card>
  );
}

/** New session (optionally starting from a copy of one), or edit a session's day and time. */
export function SessionDialog({ open, edit, copy, current, onClose }: {
  open: boolean; edit?: Session; copy?: Session; current?: Session; onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [day, setDay] = useState(today());
  const [list, setList] = useState<Session[]>([]);
  const [touched, setTouched] = useState(false); // hours or time of day picked by hand: keep them
  const [period, setPeriod] = useState<Period>("morning");
  const [note, setNote] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [hallIds, setHallIds] = useState<number[]>([]);
  const halls = useHalls(open);
  const saveHalls = useSaveHalls();
  const [copyIt, setCopyIt] = useState(false);
  const [busy, setBusy] = useState(false);
  const label = useSessionLabel();
  const from = copy ?? current;

  useEffect(() => {
    if (!open) return;
    setTouched(!!edit);
    if (edit) { setDay(edit.day || today()); setPeriod(edit.period); setNote(edit.note); setStart(edit.start_time); setEnd(edit.end_time); setHallIds(edit.hall_ids); return; }
    setHallIds(copy ? copy.hall_ids : []);
    setNote(""); setCopyIt(!!copy);
    // the next session: after the last one of that day (not after the one that happens to be open)
    api.sessions.state().then((st) => {
      setList(st.sessions);
      const d0 = from?.day || today();
      const s0 = suggestHours(d0, st.sessions);
      const d = s0.full ? addDays(d0, 1) : d0;
      apply(d, s0.full ? suggestHours(d, st.sessions) : s0);
    }).catch(() => {});
  }, [open, edit, copy, from]); // eslint-disable-line react-hooks/exhaustive-deps

  function apply(d: string, s: ReturnType<typeof suggestHours>) { setDay(d); setStart(s.start); setEnd(s.end); setPeriod(s.period); }
  const changeDay = (d: string) => {
    if (edit || touched) { setDay(d); return; }
    apply(d, suggestHours(d, list));
  };

  const save = async () => {
    setBusy(true);
    try {
      const hours = { start_time: start, end_time: start ? end : "" };
      if (edit) {
        await api.sessions.update(edit.id, { day, period, note, ...hours });
        await saveHalls(edit, hallIds, false);
      } else await api.sessions.create({ day, period, note, ...hours, hall_ids: hallIds, copy_from: copyIt && from ? from.id : null });
      dataChanged();
      onClose();
    } catch (e) { toast.error(errorText(t, e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} title={edit ? t("ses.edit") : t("ses.add")} description={edit ? undefined : t("ses.addBody")}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} disabled={noneOf(halls, hallIds)} onClick={save}>{edit ? t("save") : <><Plus />{t("ses.add")}</>}</Button></>}>
      <div className="grid gap-4">
        <Field label={t("ses.day")}><DateField value={day} onChange={changeDay} /></Field>
        <Field label={t("ses.period")}>
          <Segmented<Period> className="w-full [&>button]:flex-1 [&>button]:justify-center" value={period} onChange={(v) => { setPeriod(v); setTouched(true); }} options={[
            { value: "morning", label: t("ses.morning"), icon: <Sun /> }, { value: "evening", label: t("ses.evening"), icon: <Moon /> },
          ]} />
        </Field>
        <Field label={<>{t("ses.hours")} <span className="font-normal text-muted">({t("optional")})</span></>} hint={t("ses.hoursHint")}>
          <div className="flex flex-wrap items-center gap-2">
            <TimeInput label={t("ses.from")} value={start} lang={lang} onChange={(v) => {
              setTouched(true);
              setStart(v);
              if (v) setPeriod(isEvening(v) ? "evening" : "morning");
              if (v && start && end) { const e = shiftHours(start, end, v); if (e > v) setEnd(e); }
              else if (v && !end) { const e = shiftHours("00:00", "02:00", v); if (e > v) setEnd(e); } // two hours by default
            }} />
            <span className="text-muted">–</span>
            <TimeInput label={t("ses.to")} value={end} lang={lang} disabled={!start} onChange={(v) => { setTouched(true); setEnd(v); }} />
            {start && <Button size="iconSm" variant="ghost" aria-label={t("ses.clearHours")} title={t("ses.clearHours")} onClick={() => { setTouched(true); setStart(""); setEnd(""); }}><X /></Button>}
          </div>
          {start && end && end <= start && <p className="mt-1 text-[12px] text-danger">{t("err.bad_time")}</p>}
        </Field>
        <Field label={t("ses.halls")} hint={noneOf(halls, hallIds) ? <span className="text-danger">{t("ses.pickSome")}</span> : t("ses.hallsHint")}>
          <HallPicker halls={halls} value={hallIds} onChange={setHallIds} />
        </Field>
        <Field label={<>{t("ses.note")} <span className="font-normal text-muted">({t("optional")})</span></>}>
          {(i) => <Input id={i} value={note} placeholder={t("ses.notePh")} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        {!edit && from && (
          <Checkbox className="rounded-md border border-border px-3 py-2.5" checked={copyIt} onChange={setCopyIt}
            label={<span className="grid gap-0.5"><span>{t("ses.copyFrom")}</span><span className="text-[12px] font-normal text-muted">{label(from, true)}</span></span>} />
        )}
        <p className="flex items-start gap-2 text-[12px] text-muted"><CalendarDays className="mt-0.5 size-3.5 shrink-0" />{t("ses.hint")}</p>
      </div>
    </Dialog>
  );
}

/** A 12-hour time: hour and minutes typed as "8:30", and ص/م (AM/PM). The value stays "HH:MM". */
export function TimeInput({ label, value, onChange, disabled, lang }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; lang: string }) {
  const shown = (v: string) => { if (!v) return ""; const { h, m } = to12(v); return `${h}:${String(m).padStart(2, "0")}`; };
  const [text, setText] = useState(shown(value));
  const [pm, setPm] = useState(value ? to12(value).pm : false);
  useEffect(() => { setText(shown(value)); if (value) setPm(to12(value).pm); }, [value]);
  const parse = (raw: string, isPm: boolean) => {
    const m = raw.trim().replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[.٫،]/g, ":").match(/^(\d{1,2})(?::(\d{1,2}))?$/);
    if (!m) return null;
    const h = Number(m[1]), mm = Number(m[2] ?? 0);
    if (h < 1 || h > 12 || mm > 59) return null;
    return from12(h, mm, isPm);
  };
  const type = (raw: string) => {
    setText(raw);
    if (!raw.trim()) { onChange(""); return; }
    // a first time typed: 7–11 is the morning, 12–6 the afternoon
    let p = pm;
    if (!value) { const h = Number(raw.split(/[:.]/)[0]); if (h) { p = h === 12 || h <= 6; setPm(p); } }
    const v = parse(raw, p);
    if (v) onChange(v);
  };
  const flip = (p: boolean) => { setPm(p); const v = parse(text, p); if (v) onChange(v); };
  const bad = !!text.trim() && !parse(text, pm);
  const am = lang === "ar" ? "ص" : "AM", pmL = lang === "ar" ? "م" : "PM";
  return (
    <div className={cn("flex h-9 min-w-[11.5rem] flex-1 items-center gap-2 rounded-md border bg-surface ps-3 pe-1 focus-within:border-brand",
      bad ? "border-danger" : "border-border", disabled && "pointer-events-none opacity-50")}>
      <span className="text-[12px] text-muted">{label}</span>
      <input dir="ltr" inputMode="numeric" value={text} disabled={disabled} placeholder="8:30" aria-label={label}
        onChange={(e) => type(e.target.value)} onBlur={() => !bad && setText(shown(value))}
        className="tabular h-full w-14 min-w-0 flex-1 bg-transparent text-center text-[14px] outline-none placeholder:text-muted/50" />
      <span className="flex shrink-0 rounded bg-surface-2 p-0.5 text-[12px]">
        {[false, true].map((p) => (
          <button key={String(p)} type="button" disabled={disabled} onClick={() => flip(p)} aria-pressed={pm === p}
            className={cn("rounded px-2 py-0.5 transition-colors", pm === p ? "bg-surface font-semibold shadow-sm" : "text-muted hover:text-fg")}>
            {p ? pmL : am}
          </button>
        ))}
      </span>
    </div>
  );
}

const noneOf = (halls: Hall[] | null, ids: number[]) =>
  !!halls && ids.length > 0 && !halls.some((h) => h.active && h.location_active && ids.includes(h.id));

function useHalls(open: boolean) {
  const [halls, setHalls] = useState<Hall[] | null>(null);
  useEffect(() => { if (open) { setHalls(null); api.halls.list().then(setHalls).catch(() => setHalls([])); } }, [open]);
  return halls;
}

/** Save a session's halls; invigilators freed from halls taken out can be put back with undo. */
function useSaveHalls() {
  const { t } = useI18n();
  const toast = useToast();
  return async (x: Session, ids: number[], announce = true) => {
    if ([...x.hall_ids].sort().join() === [...ids].sort().join()) return;
    const r = await api.sessions.update(x.id, { hall_ids: ids });
    dataChanged();
    const previous: Assignment[] = r.previous ?? [];
    if (previous.length) {
      toast.success(t("ses.freed", { n: previous.length }), {
        label: t("undo"), run: async () => { await api.sessions.update(x.id, { hall_ids: x.hall_ids }); await api.dist.restore(previous); dataChanged(); },
      });
    } else if (announce) toast.success(t("ses.hallsSaved"));
  };
}

/** Only the halls of one session: a list to click through. */
export function SessionHallsDialog({ session, onClose }: { session: Session | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const label = useSessionLabel();
  const halls = useHalls(!!session);
  const saveHalls = useSaveHalls();
  const [ids, setIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (session) setIds(session.hall_ids); }, [session]);
  const save = async () => {
    if (!session) return;
    setBusy(true);
    try { await saveHalls(session, ids); onClose(); } catch (e) { toast.error(errorText(t, e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!session} onClose={onClose} title={t("ses.hallsTitle")}
      description={session ? <>{label(session, true)}<br />{t("ses.hallsBody")}</> : undefined}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} disabled={noneOf(halls, ids)} onClick={save}>{t("save")}</Button></>}>
      <HallPicker halls={halls} value={ids} onChange={setIds} />
      {noneOf(halls, ids) && <p className="mt-2 text-[12px] text-danger">{t("ses.pickSome")}</p>}
    </Dialog>
  );
}
