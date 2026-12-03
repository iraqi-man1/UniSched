import { useEffect, useState } from "react";
import { Archive, CalendarDays, Check, Copy, FolderOpen, Pencil, Plus, Trash2, Users } from "lucide-react";
import { api } from "../lib/engine";
import { errorText, useI18n } from "../lib/i18n";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn } from "../lib/utils";
import { dayLabel, hoursText, periodKey } from "../lib/dates";
import type { ExamInfo, Session } from "../lib/types";
import { Card, CardHeader, Page, PageHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Segmented } from "../components/ui/controls";
import { Dialog, useConfirm } from "../components/ui/dialog";
import { Field, Input } from "../components/ui/input";
import { Skeleton } from "../components/ui/misc";
import { useToast } from "../components/ui/toast";
import { PeriodIcon, SessionDialog, useSessionLabel } from "../components/SessionBar";

/** The exam rounds (the archive) and the sessions of the open one. */
export default function ExamsPage() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const st = useAsync(() => api.sessions.state());
  const exams = useAsync(() => api.exams.list());
  useDataChanged(() => { st.reload(); exams.reload(); });
  const [sesDialog, setSesDialog] = useState<{ edit?: Session; copy?: Session } | null>(null);
  const [newExam, setNewExam] = useState(false);
  const [rename, setRename] = useState<ExamInfo | null>(null);
  const label = useSessionLabel();
  const s = st.data;

  const openSession = async (id: number) => { try { await api.sessions.open(id); dataChanged(); } catch (e) { toast.fail(e); } };
  const removeSession = async (x: Session) => {
    if (!(await confirm({ title: t("ses.delete"), body: t("ses.deleteBody", { s: label(x, true) }), confirm: t("delete"), danger: true }))) return;
    try { await api.sessions.remove(x.id); dataChanged(); } catch (e) { toast.fail(e); }
  };
  const openExam = async (e: ExamInfo) => {
    try { await api.exams.open(e.id); dataChanged(); toast.success(t("exams.opened", { name: e.name })); } catch (err) { toast.fail(err); }
  };
  const removeExam = async (e: ExamInfo) => {
    if (!(await confirm({ title: t("exams.delete"), body: t("exams.deleteBody", { name: e.name }), confirm: t("delete"), danger: true }))) return;
    try { await api.exams.remove(e.id); dataChanged(); } catch (err) { toast.fail(err); }
  };
  const current = exams.data?.find((e) => e.current);

  return (
    <Page>
      <PageHeader title={t("page.exams")} subtitle={t("exams.subtitle")} actions={
        <Button variant="primary" onClick={() => setNewExam(true)}><Plus />{t("exams.new")}</Button>
      } />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        {/* the open exam and its sessions */}
        <Card className="u-rise h-fit overflow-hidden">
          <CardHeader icon={<CalendarDays />} title={s ? s.exam.name : "…"} description={t("exams.sessionsHint")}
            actions={<>
              {current && <Button size="sm" variant="ghost" onClick={() => setRename(current)}><Pencil />{t("exams.rename")}</Button>}
              <Button size="sm" variant="subtle" onClick={() => setSesDialog({})}><Plus />{t("ses.add")}</Button>
            </>} />
          {!s ? <div className="grid gap-2 p-4"><Skeleton className="h-12" /><Skeleton className="h-12" /></div> : (
            <div className="divide-y divide-border">
              {s.sessions.map((x, i) => (
                <div key={x.id} className={cn("u-rise flex items-center gap-3 px-5 py-3", x.current && "bg-accent-soft/60")} style={{ ["--i" as string]: i }}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-md bg-surface-2"><PeriodIcon p={x.period} className="size-[18px]" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-semibold">{x.day ? dayLabel(x.day, lang, true) : t("ses.noDay")}</div>
                    <div className="truncate text-[12px] text-muted">{t(periodKey(x.period))}{x.start_time && <> · <span dir="ltr" className="tabular">{hoursText(x)}</span></>}{x.note && ` · ${x.note}`}</div>
                  </div>
                  <div className="hidden w-36 sm:block">
                    <div className="mb-1 flex justify-between text-[11.5px] text-muted"><span>{t("ses.filled")}</span><span dir="ltr" className="tabular">{x.filled}/{x.needed}</span></div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${x.needed ? Math.min(100, (x.filled / x.needed) * 100) : 0}%` }} />
                    </div>
                  </div>
                  {x.absences > 0 && <Badge tone="warning">{t("ses.absentN", { n: x.absences })}</Badge>}
                  <div className="flex shrink-0 items-center gap-1">
                    {x.current ? <Badge tone="accent"><Check />{t("ses.open")}</Badge>
                      : <Button size="sm" onClick={() => openSession(x.id)}><FolderOpen />{t("ses.openIt")}</Button>}
                    <Button size="iconSm" variant="ghost" title={t("ses.edit")} aria-label={t("ses.edit")} onClick={() => setSesDialog({ edit: x })}><Pencil /></Button>
                    <Button size="iconSm" variant="ghost" title={t("ses.copy")} aria-label={t("ses.copy")} onClick={() => setSesDialog({ copy: x })}><Copy /></Button>
                    <Button size="iconSm" variant="ghost" title={t("ses.delete")} aria-label={t("ses.delete")} disabled={s.sessions.length < 2} onClick={() => removeSession(x)}><Trash2 /></Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* the archive */}
        <Card className="u-rise h-fit overflow-hidden" style={{ ["--i" as string]: 1 }}>
          <CardHeader icon={<Archive />} title={t("exams.archive")} description={t("exams.archiveHint")} />
          {!exams.data ? <div className="grid gap-2 p-4"><Skeleton className="h-16" /><Skeleton className="h-16" /></div> : (
            <div className="grid gap-2 p-3">
              {exams.data.map((e) => (
                <div key={e.id} className={cn("rounded-lg border p-3", e.current ? "border-brand bg-accent-soft/50" : "border-border")}>
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13.5px] font-semibold">{e.name}</span>
                        {e.current && <Badge tone="accent">{t("exams.current")}</Badge>}
                      </div>
                      <div className="mt-0.5 text-[12px] text-muted">
                        {e.first_day ? (e.first_day === e.last_day ? dayLabel(e.first_day, lang, true) : `${dayLabel(e.first_day, lang)} – ${dayLabel(e.last_day!, lang, true)}`) : t("ses.noDay")}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                    <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" />{t("exams.nSessions", { n: e.sessions })}</span>
                    <span className="inline-flex items-center gap-1"><Users className="size-3.5" />{t("exams.nDuties", { n: e.duties, p: e.people })}</span>
                  </div>
                  <div className="mt-2.5 flex items-center gap-1">
                    {!e.current && <Button size="sm" onClick={() => openExam(e)}><FolderOpen />{t("ses.openIt")}</Button>}
                    <Button size="sm" variant="ghost" onClick={() => setRename(e)}><Pencil />{t("exams.rename")}</Button>
                    {!e.current && <Button size="sm" variant="ghost" className="ms-auto text-danger hover:bg-danger-soft" onClick={() => removeExam(e)}><Trash2 />{t("delete")}</Button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <SessionDialog open={!!sesDialog} edit={sesDialog?.edit} copy={sesDialog?.copy} current={s?.session} onClose={() => setSesDialog(null)} />
      <NewExamDialog open={newExam} currentName={s?.exam.name ?? ""} currentId={s?.exam.id} onClose={() => setNewExam(false)} />
      <RenameDialog exam={rename} onClose={() => setRename(null)} />
    </Page>
  );
}

type Start = "empty" | "sessions" | "all";

function NewExamDialog({ open, currentName, currentId, onClose }: { open: boolean; currentName: string; currentId?: number; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState("");
  const [start, setStart] = useState<Start>("empty");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setName(""); setStart("empty"); } }, [open]);
  const save = async () => {
    setBusy(true);
    try {
      await api.exams.create({ name, copy_from: start === "empty" ? null : currentId, copy_assignments: start === "all" });
      dataChanged();
      toast.success(t("exams.created", { name }));
      onClose();
    } catch (e) { toast.error(errorText(t, e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title={t("exams.new")} description={t("exams.newBody")}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={save}><Plus />{t("exams.create")}</Button></>}>
      <div className="grid gap-4">
        <Field label={t("exams.name")}>{(i) => <Input id={i} autoFocus value={name} placeholder={t("exams.namePh")} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) save(); }} />}</Field>
        <Field label={t("exams.start")} hint={start === "empty" ? t("exams.startEmptyHint") : t("exams.startCopyHint", { name: currentName })}>
          <Segmented<Start> className="w-full [&>button]:flex-1 [&>button]:justify-center" value={start} onChange={setStart} options={[
            { value: "empty", label: t("exams.startEmpty") }, { value: "sessions", label: t("exams.startSessions") }, { value: "all", label: t("exams.startAll") },
          ]} />
        </Field>
      </div>
    </Dialog>
  );
}

function RenameDialog({ exam, onClose }: { exam: ExamInfo | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState("");
  useEffect(() => { if (exam) setName(exam.name); }, [exam]);
  const save = async () => {
    if (!exam) return;
    try { await api.exams.update(exam.id, { name }); dataChanged(); onClose(); } catch (e) { toast.fail(e); }
  };
  return (
    <Dialog open={!!exam} onClose={onClose} title={t("exams.rename")}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" disabled={!name.trim()} onClick={save}>{t("save")}</Button></>}>
      <Field label={t("exams.name")}>{(i) => <Input id={i} autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); }} />}</Field>
    </Dialog>
  );
}
