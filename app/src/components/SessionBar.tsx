import { useEffect, useState } from "react";
import { Archive, CalendarDays, Copy, Moon, Pencil, Plus, Sun, Trash2 } from "lucide-react";
import { api } from "../lib/engine";
import { errorText, useI18n } from "../lib/i18n";
import { navigate } from "../lib/router";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn } from "../lib/utils";
import { addDays, dayLabel, dayShort, periodKey, today, weekday } from "../lib/dates";
import type { Period, Session } from "../lib/types";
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
  return (s: Pick<Session, "day" | "period">, long = false) =>
    [s.day ? (long ? dayLabel(s.day, lang) : `${weekday(s.day, lang)} ${dayShort(s.day)}`) : t("ses.noDay"), t(periodKey(s.period))].join(" · ");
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
              { label: t("ses.copy"), icon: <Copy />, run: () => setDialog({ copy: x }) },
              { label: t("ses.delete"), icon: <Trash2 />, danger: true, disabled: (s?.sessions.length ?? 0) < 2, run: () => remove(x) },
            ])}
            className={cn("u-press flex shrink-0 items-center gap-2 rounded-md border px-3 py-1.5 text-start transition-colors",
              x.current ? "border-brand bg-accent-soft" : "border-transparent hover:bg-surface-2")}>
            <PeriodIcon p={x.period} className="size-4" />
            <span className="grid leading-tight">
              <span className={cn("text-[13px]", x.current ? "font-semibold" : "font-medium")}>{x.day ? `${weekday(x.day, lang)} ${dayShort(x.day)}` : t("ses.noDay")}</span>
              <span className="text-[11px] text-muted">{t(periodKey(x.period))} · <span dir="ltr" className="tabular">{x.filled}/{s?.needed ?? 0}</span></span>
            </span>
          </button>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-1 border-s border-border px-2">
        {s && <Button size="sm" variant="ghost" onClick={() => setDialog({ edit: s.session })} aria-label={t("ses.edit")} title={t("ses.edit")}><Pencil /></Button>}
        <Button size="sm" variant="subtle" onClick={() => setDialog({})}><Plus />{t("ses.add")}</Button>
      </div>
      <SessionDialog open={!!dialog} edit={dialog?.edit} copy={dialog?.copy} current={s?.session} onClose={() => setDialog(null)} />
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
  const [copyIt, setCopyIt] = useState(false);
  const [busy, setBusy] = useState(false);
  const label = useSessionLabel();
  const from = copy ?? current;

  useEffect(() => {
    if (!open) return;
    if (edit) { setDay(edit.day || today()); setPeriod(edit.period); setNote(edit.note); return; }
    // the next session after the current one: its evening, or the next morning
    const base = from;
    if (base?.day && base.period === "morning") { setDay(base.day); setPeriod("evening"); }
    else { setDay(base?.day ? addDays(base.day, 1) : today()); setPeriod("morning"); }
    setNote(""); setCopyIt(!!copy);
  }, [open, edit, copy, from]);

  const save = async () => {
    setBusy(true);
    try {
      if (edit) await api.sessions.update(edit.id, { day, period, note });
      else await api.sessions.create({ day, period, note, copy_from: copyIt && from ? from.id : null });
      dataChanged();
      onClose();
    } catch (e) { toast.error(errorText(t, e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} title={edit ? t("ses.edit") : t("ses.add")} description={edit ? undefined : t("ses.addBody")}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} onClick={save}>{edit ? t("save") : <><Plus />{t("ses.add")}</>}</Button></>}>
      <div className="grid gap-4">
        <Field label={t("ses.day")}><DateField value={day} onChange={setDay} /></Field>
        <Field label={t("ses.period")}>
          <Segmented<Period> className="w-full [&>button]:flex-1 [&>button]:justify-center" value={period} onChange={setPeriod} options={[
            { value: "morning", label: t("ses.morning"), icon: <Sun /> }, { value: "evening", label: t("ses.evening"), icon: <Moon /> },
          ]} />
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
