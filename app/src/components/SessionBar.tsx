import { useEffect, useState } from "react";
import { Archive, CalendarDays, Copy, DoorOpen, Moon, Pencil, Plus, Sun, Trash2, X } from "lucide-react";
import { api } from "../lib/engine";
import { errorText, useI18n } from "../lib/i18n";
import { navigate } from "../lib/router";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn } from "../lib/utils";
import { addDays, dayLabel, dayShort, hoursText, isEvening, periodKey, shiftHours, today, weekday } from "../lib/dates";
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
      hoursText(s)].filter(Boolean).join(" · ");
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
                {x.start_time ? <span dir="ltr" className="tabular">{hoursText(x)}</span> : t(periodKey(x.period))} · <span dir="ltr" className="tabular">{x.filled}/{x.needed}</span>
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
  const { t } = useI18n();
  const toast = useToast();
  const [day, setDay] = useState(today());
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
    if (edit) { setDay(edit.day || today()); setPeriod(edit.period); setNote(edit.note); setStart(edit.start_time); setEnd(edit.end_time); setHallIds(edit.hall_ids); return; }
    setHallIds(copy ? copy.hall_ids : []);
    const base = from;
    if (base?.day && base.end_time) {
      // with hours: the next session the same day, right after this one and as long
      const s0 = base.end_time, e0 = shiftHours(base.start_time, base.end_time, s0);
      setDay(base.day); setStart(s0); setEnd(e0 > s0 ? e0 : ""); setPeriod(isEvening(s0) ? "evening" : base.period);
    } else {
      // the next session after the current one: its evening, or the next morning
      if (base?.day && base.period === "morning") { setDay(base.day); setPeriod("evening"); }
      else { setDay(base?.day ? addDays(base.day, 1) : today()); setPeriod("morning"); }
      setStart(""); setEnd("");
    }
    setNote(""); setCopyIt(!!copy);
  }, [open, edit, copy, from]);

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
        <Field label={t("ses.day")}><DateField value={day} onChange={setDay} /></Field>
        <Field label={t("ses.period")}>
          <Segmented<Period> className="w-full [&>button]:flex-1 [&>button]:justify-center" value={period} onChange={setPeriod} options={[
            { value: "morning", label: t("ses.morning"), icon: <Sun /> }, { value: "evening", label: t("ses.evening"), icon: <Moon /> },
          ]} />
        </Field>
        <Field label={<>{t("ses.hours")} <span className="font-normal text-muted">({t("optional")})</span></>} hint={t("ses.hoursHint")}>
          <div className="flex items-center gap-2" dir="ltr">
            <TimeInput label={t("ses.from")} value={start} onChange={(v) => {
              setStart(v);
              if (v) setPeriod(isEvening(v) ? "evening" : "morning");
              if (v && start && end) { const e = shiftHours(start, end, v); if (e > v) setEnd(e); }
            }} />
            <span className="text-muted">–</span>
            <TimeInput label={t("ses.to")} value={end} disabled={!start} onChange={setEnd} />
            {start && <Button size="iconSm" variant="ghost" aria-label={t("ses.clearHours")} title={t("ses.clearHours")} onClick={() => { setStart(""); setEnd(""); }}><X /></Button>}
          </div>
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

function TimeInput({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <label className={cn("flex flex-1 items-center gap-2 rounded-md border border-border bg-surface px-3 focus-within:border-brand", disabled && "opacity-50")}>
      <span className="text-[12px] text-muted">{label}</span>
      <input type="time" step={300} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
        className="tabular h-9 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none" />
    </label>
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
