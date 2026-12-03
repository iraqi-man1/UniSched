import { useEffect, useMemo, useState } from "react";
import { CalendarRange, ClipboardPaste, FileSpreadsheet, Pencil, Plus, TriangleAlert, X } from "lucide-react";
import { api } from "../lib/engine";
import { useI18n } from "../lib/i18n";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn, num } from "../lib/utils";
import { dayLabel, hoursText, today } from "../lib/dates";
import { downloadBase64, pickSavePath } from "../lib/files";
import type { Cohort, TimetableEntry, TimetableProblem } from "../lib/types";
import { Card, CardHeader } from "./ui/card";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Checkbox } from "./ui/controls";
import { Dialog } from "./ui/dialog";
import { Field, Input, Textarea } from "./ui/input";
import { DateField } from "./ui/date";
import { Select } from "./ui/select";
import { EmptyState, Skeleton } from "./ui/misc";
import { useToast } from "./ui/toast";
import { TimeInput } from "./SessionBar";

type Draft = Omit<TimetableEntry, "id" | "students">;
const blank = (day = today()): Draft => ({ day, start_time: "08:30", end_time: "10:30", department: "", stage: "", subject: "" });
const name = (e: { department: string; stage: string }) => [e.department, e.stage].filter(Boolean).join(" — ");

/** The exam timetable of the open exam: every line is one stage of one department sitting one subject. */
export function TimetableCard({ cohorts }: { cohorts: Cohort[] | null }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const days = useAsync(() => api.timetable.days());
  const problems = useAsync(() => api.timetable.problems());
  useDataChanged(() => { days.reload(); problems.reload(); });
  const [draft, setDraft] = useState<Draft>(blank);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [pasting, setPasting] = useState(false);

  const depts = useMemo(() => [...new Set((cohorts ?? []).map((c) => c.department))], [cohorts]);
  const stages = useMemo(() => (cohorts ?? []).filter((c) => c.department === draft.department).map((c) => c.stage), [cohorts, draft.department]);
  const bad = new Set((problems.data ?? []).flatMap((p) => (p.code === "short" ? [] : p.ids)));
  const total = days.data?.reduce((n, d) => n + d.blocks.reduce((m, b) => m + b.exams.length, 0), 0) ?? 0;

  const save = async () => {
    setBusy(true);
    try {
      if (editing) await api.timetable.update(editing, draft); else await api.timetable.create(draft);
      setEditing(null);
      setDraft((d) => ({ ...blank(d.day), start_time: d.start_time, end_time: d.end_time, department: d.department }));
      dataChanged();
    } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };
  const remove = async (e: TimetableEntry) => {
    try {
      const r = await api.timetable.remove([e.id]);
      dataChanged();
      toast.success(t("deletedN", { n: 1 }), { label: t("undo"), run: async () => { await api.timetable.restore(r.snapshot); dataChanged(); } });
    } catch (err) { toast.fail(err); }
  };
  const exportExcel = async () => {
    try {
      const path = await pickSavePath("UniSched-timetable.xlsx", [{ name: "Excel", extensions: ["xlsx"] }]);
      if (path === undefined) return;
      const r = await api.timetable.exportExcel({ path: path ?? undefined, lang });
      if (r.base64) downloadBase64(r.file_name, r.base64);
      toast.success(t("rep.exported", { name: r.file_name ?? "xlsx" }));
    } catch (e) { toast.fail(e); }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[24rem_minmax(0,1fr)]">
      {/* add or edit one exam */}
      <Card className="u-rise h-fit">
        <CardHeader icon={editing ? <Pencil /> : <Plus />} title={t(editing ? "tt.edit" : "tt.add")} description={t("tt.addHint")} />
        <div className="grid gap-3 p-4">
          <Field label={t("plan.day")}><DateField value={draft.day} onChange={(day) => setDraft({ ...draft, day })} /></Field>
          <div className="flex gap-2">
            <TimeInput label={t("ses.from")} value={draft.start_time} onChange={(v) => setDraft({ ...draft, start_time: v })} lang={lang} />
            <TimeInput label={t("ses.to")} value={draft.end_time} onChange={(v) => setDraft({ ...draft, end_time: v })} lang={lang} />
          </div>
          <Field label={t("stu.dept")}>
            <Select<string> value={draft.department} onChange={(v) => setDraft({ ...draft, department: v, stage: "" })} placeholder={t("stu.noDept")}
              options={[...(draft.department && !depts.includes(draft.department) ? [draft.department] : []), ...depts].map((d) => ({ value: d, label: d || t("stu.noDept") }))}
              other={(v) => setDraft({ ...draft, department: v, stage: "" })} otherLabel={t("tt.otherDept")} />
          </Field>
          <Field label={t("stu.stage")}>
            <Select<string> value={draft.stage} onChange={(v) => setDraft({ ...draft, stage: v })} placeholder={t("tt.pickStage")}
              options={[...(draft.stage && !stages.includes(draft.stage) ? [draft.stage] : []), ...stages].map((x) => ({ value: x, label: x }))}
              other={(v) => setDraft({ ...draft, stage: v })} otherLabel={t("halls.otherStage")} />
          </Field>
          <Field label={t("tt.subject")}>{(i) => <Input id={i} value={draft.subject} placeholder={t("tt.subjectPh")}
            onChange={(e) => setDraft({ ...draft, subject: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") void save(); }} />}</Field>
          <div className="flex gap-2">
            <Button variant="primary" loading={busy} disabled={!draft.department && !draft.stage} onClick={save}>{editing ? <Pencil /> : <Plus />}{t(editing ? "save" : "tt.add")}</Button>
            {editing && <Button onClick={() => { setEditing(null); setDraft(blank(draft.day)); }}>{t("cancel")}</Button>}
          </div>
        </div>
      </Card>

      {/* the timetable */}
      <Card className="u-rise h-fit overflow-hidden">
        <CardHeader icon={<CalendarRange />} title={t("tt.title")} description={t("tt.hint")} actions={<>
          {!!total && <Badge>{t("tt.count", { n: total })}</Badge>}
          <Button size="sm" variant="ghost" onClick={exportExcel}><FileSpreadsheet />{t(total ? "tt.export" : "tt.template")}</Button>
          <Button size="sm" variant="subtle" onClick={() => setPasting(true)}><ClipboardPaste />{t("tt.paste")}</Button>
        </>} />
        {!!problems.data?.length && (
          <div className="mx-4 mt-4 grid gap-1 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-[12.5px] text-warning">
            {problems.data.map((p, i) => <div key={i} className="flex items-start gap-2"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" /><ProblemText p={p} /></div>)}
          </div>
        )}
        {!days.data ? <div className="grid gap-2 p-4"><Skeleton className="h-16" /><Skeleton className="h-16" /></div> : !days.data.length ? (
          <EmptyState icon={<CalendarRange />} title={t("tt.empty")} body={t("tt.emptyBody")} action={<Button onClick={() => setPasting(true)}><ClipboardPaste />{t("tt.paste")}</Button>} />
        ) : (
          <div className="grid gap-4 p-4">
            {days.data.map((d) => (
              <div key={d.day} className="grid gap-2">
                <h4 className="font-kufi text-[14.5px] font-bold">{dayLabel(d.day, lang, true)}</h4>
                {d.blocks.map((b, bi) => (
                  <div key={bi} className="rounded-lg border border-border">
                    <div className="flex items-baseline gap-2 border-b border-border bg-surface-2/50 px-3 py-1.5">
                      <span className="text-[12.5px] font-semibold">{t("tt.sitting", { n: bi + 1 })}</span>
                      <span className="text-xs text-muted">{hoursText(b, lang)} · {t("stu.total", { n: num(b.students) })}</span>
                      {b.exams.length > 1 && <span className="ms-auto text-[11.5px] text-muted">{t("tt.together")}</span>}
                    </div>
                    {b.exams.map((e) => (
                      <div key={e.id} className={cn("flex items-center gap-3 px-3 py-1.5 text-[13px]", bad.has(e.id) && "bg-warning-soft/50", editing === e.id && "bg-accent-soft/60")}>
                        <span className="w-36 shrink-0 text-xs text-muted">{hoursText(e, lang)}</span>
                        <span className="min-w-0 flex-1 truncate font-medium">{name(e) || "—"}</span>
                        <span className="min-w-0 flex-1 truncate text-muted">{e.subject}</span>
                        <span className={cn("w-12 text-end tabular text-xs", !e.students && "text-danger")}>{num(e.students)}</span>
                        <Button size="iconSm" variant="ghost" title={t("edit")} onClick={() => { setEditing(e.id); setDraft({ day: e.day, start_time: e.start_time, end_time: e.end_time, department: e.department, stage: e.stage, subject: e.subject }); }}><Pencil /></Button>
                        <Button size="iconSm" variant="ghost" title={t("delete")} className="hover:text-danger" onClick={() => remove(e)}><X /></Button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </Card>
      <PasteDialog open={pasting} onClose={() => setPasting(false)} />
    </div>
  );
}

function ProblemText({ p }: { p: TimetableProblem }) {
  const { t, lang } = useI18n();
  const day = dayLabel(p.day, lang);
  if (p.code === "double") return <span>{t("tt.double", { day, group: p.group, a: p.a || "—", b: p.b || "—" })}</span>;
  if (p.code === "no_students") return <span>{t("tt.noStudents", { day, group: p.group })}</span>;
  return <span>{t("tt.short", { day, hours: hoursText(p, lang), n: num(p.students - p.seats), students: num(p.students), seats: num(p.seats) })}</span>;
}

const HEAD = ["اليوم", "day", "التاريخ", "date"];
function PasteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [text, setText] = useState("");
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setText(""); setReplace(false); } }, [open]);
  const rows = useMemo(() => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const p = l.split(/\t|,|،|;/).map((x) => x.trim());
    return { day: p[0] ?? "", start_time: p[1] ?? "", end_time: p[2] ?? "", department: p[3] ?? "", stage: p[4] ?? "", subject: p[5] ?? "" };
  }).filter((r) => !HEAD.includes(r.day.toLowerCase().replace("﻿", ""))), [text]);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.timetable.import(rows, replace);
      dataChanged();
      if (r.skipped.length) toast.info(t("tt.importSkipped", { added: r.added, n: r.skipped.length, rows: r.skipped.slice(0, 5).map((x) => x.row).join("، ") }));
      else toast.success(t("tt.imported", { n: r.added }));
      onClose();
    } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title={t("tt.paste")} description={t("tt.pasteHint")} wide
      footer={<>
        <Checkbox checked={replace} onChange={setReplace} label={t("tt.replace")} className="me-auto" />
        <span className="text-[13px] text-muted">{t("tt.pasteN", { n: rows.length })}</span>
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button variant="primary" disabled={!rows.length} loading={busy} onClick={submit}>{t("add")}</Button>
      </>}>
      <div className="grid gap-3">
        <Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} className="min-h-56 font-sans" dir="auto"
          placeholder={"2026-12-06\t8:30 ص\t10:30 ص\tعلوم الحاسوب\tالثانية\tالبرمجة\n6/12/2026\t12:00 م\t2:00 م\tالفيزياء\tالثالثة\tالكهربائية"} />
        {!!rows.length && (
          <div className="max-h-48 overflow-auto rounded-md border border-border text-[12.5px]">
            {rows.slice(0, 40).map((r, i) => (
              <div key={i} className="grid grid-cols-[6rem_8rem_1fr_1fr] gap-2 border-b border-border px-2.5 py-1 last:border-0">
                <span>{r.day}</span><span className="text-muted">{r.start_time} – {r.end_time}</span>
                <span className="truncate">{name(r)}</span><span className="truncate text-muted">{r.subject}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
