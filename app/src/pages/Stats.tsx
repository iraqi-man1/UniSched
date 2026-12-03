import { Fragment, useMemo, useState } from "react";
import { BarChart3, ChevronDown, Crown, FileSpreadsheet, Search, UserX, Users } from "lucide-react";
import { api } from "../lib/engine";
import { useI18n, type Key } from "../lib/i18n";
import { useAsync, useDataChanged } from "../lib/useAsync";
import { cn } from "../lib/utils";
import { downloadBase64, pickSavePath } from "../lib/files";
import { dayShort, hoursText, periodKey, weekday } from "../lib/dates";
import type { StatPerson } from "../lib/types";
import { Card, Page, PageHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";
import { Select } from "../components/ui/select";
import { Switch } from "../components/ui/controls";
import { CountUp, EmptyState, Skeleton } from "../components/ui/misc";
import { useToast } from "../components/ui/toast";
import { PeriodIcon } from "../components/SessionBar";

/** How many times each person invigilated in an exam, as hall head, absent, or as a substitute. */
export default function StatsPage() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const exams = useAsync(() => api.exams.list());
  const [examId, setExamId] = useState<number | null>(null);
  const stats = useAsync(() => api.sessions.stats(examId ?? undefined), [examId]);
  useDataChanged(() => { exams.reload(); stats.reload(); });
  const [q, setQ] = useState("");
  const [showExempt, setShowExempt] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const s = stats.data;

  const people = useMemo(() => (s?.people ?? []).filter((p) => (showExempt || !p.exempt) && (!q || p.name.includes(q) || p.specialty.includes(q))), [s, q, showExempt]);
  const max = Math.max(1, ...(s?.people ?? []).map((p) => p.duties));

  const exportExcel = async () => {
    try {
      const path = await pickSavePath("UniSched-stats.xlsx", [{ name: "Excel", extensions: ["xlsx"] }]);
      if (path === undefined) return;
      const r = await api.sessions.exportStats({ exam_id: examId ?? undefined, path: path ?? undefined, lang });
      if (r.base64) downloadBase64(r.file_name, r.base64);
      toast.success(t("rep.exported", { name: r.file_name ?? "xlsx" }));
    } catch (e) { toast.fail(e); }
  };

  return (
    <Page>
      <PageHeader title={t("page.stats")} subtitle={t("stats.subtitle")} actions={<>
        <Select<number> className="w-60" value={examId ?? exams.data?.find((e) => e.current)?.id ?? 0} onChange={setExamId}
          options={(exams.data ?? []).map((e) => ({ value: e.id, label: e.name, hint: e.current ? t("exams.current") : undefined }))} />
        <Button onClick={exportExcel} disabled={!s?.total}><FileSpreadsheet />{t("rep.exportExcel")}</Button>
      </>} />

      {!s ? <Skeleton className="h-96" /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {([["stats.sessions", s.sessions], ["stats.total", s.total], ["stats.average", s.average], ["stats.range", null]] as const).map(([k, v], i) => (
              <Card key={k} className="u-rise px-4 py-3" style={{ ["--i" as string]: i }}>
                <div className="text-[12px] text-muted">{t(k as Key)}</div>
                {v === null ? <div dir="ltr" className="tabular text-end text-[26px] font-bold leading-tight rtl:text-start">{s.min}–{s.max}</div>
                  : <CountUp value={v} className="text-[26px] font-bold leading-tight" />}
              </Card>
            ))}
          </div>
          {s.max - s.min > 1 && <p className="u-rise mb-4 rounded-lg border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13px] text-warning">{t("stats.uneven", { min: s.min, max: s.max })}</p>}

          <Card className="u-rise overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
              <div className="relative w-64">
                <Search className="pointer-events-none absolute top-1/2 size-3.5 -translate-y-1/2 text-muted" style={{ insetInlineStart: 10 }} />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} className="ps-8" />
              </div>
              <Switch size="sm" checked={showExempt} onChange={setShowExempt} label={t("stats.showExempt")} />
              <span className="ms-auto text-[12px] text-muted">{t("stats.people", { n: people.length })}</span>
            </div>
            {!s.total ? (
              <EmptyState icon={<BarChart3 />} title={t("stats.empty")} body={t("stats.emptyBody")} />
            ) : (
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border text-[12px] text-muted">
                    <th className="w-10 px-4 py-2 text-start font-medium">#</th>
                    <th className="px-2 py-2 text-start font-medium">{t("stats.name")}</th>
                    <th className="w-[34%] px-2 py-2 text-start font-medium">{t("stats.duties")}</th>
                    <th className="px-2 py-2 text-center font-medium"><span className="inline-flex items-center gap-1"><Crown className="size-3.5" />{t("stats.heads")}</span></th>
                    <th className="px-2 py-2 text-center font-medium"><span className="inline-flex items-center gap-1"><UserX className="size-3.5" />{t("stats.absences")}</span></th>
                    <th className="px-2 py-2 text-center font-medium"><span className="inline-flex items-center gap-1"><Users className="size-3.5" />{t("stats.substitutions")}</span></th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {people.map((p, i) => (
                    <Fragment key={p.id}>
                      <tr onClick={() => setOpen(open === p.id ? null : p.id)} className={cn("cursor-default border-b border-border hover:bg-surface-2/60", open === p.id && "bg-surface-2/60")}>
                        <td className="tabular px-4 py-2.5 text-muted">{i + 1}</td>
                        <td className="px-2 py-2.5">
                          <div className="flex items-center gap-2"><span className="font-medium">{p.name}</span>{p.exempt && <Badge>{t("staff.exempt")}</Badge>}</div>
                          <div className="text-[11.5px] text-muted">{t(`role.${p.role}` as Key)}{p.specialty && ` · ${p.specialty}`}</div>
                        </td>
                        <td className="px-2 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <span className="tabular w-6 text-[14px] font-bold">{p.duties}</span>
                            <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
                              <div className={cn("h-full rounded-full transition-[width] duration-500", p.duties === s.min && !p.exempt ? "bg-warning" : "bg-brand")} style={{ width: `${(p.duties / max) * 100}%` }} />
                            </div>
                          </div>
                        </td>
                        <Num n={p.heads} />
                        <Num n={p.absences} tone="warning" />
                        <Num n={p.substitutions} />
                        <td className="px-3"><ChevronDown className={cn("size-4 text-muted transition-transform", open === p.id && "rotate-180")} /></td>
                      </tr>
                      {open === p.id && <tr className="border-b border-border bg-surface-2/40"><td /><td colSpan={6} className="px-2 py-3"><SessionsOf p={p} lang={lang} /></td></tr>}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}
    </Page>
  );
}

function Num({ n, tone }: { n: number; tone?: "warning" }) {
  return <td className={cn("tabular px-2 py-2.5 text-center", !n ? "text-muted/60" : tone === "warning" ? "font-semibold text-warning" : "font-semibold")}>{n || "—"}</td>;
}

function SessionsOf({ p, lang }: { p: StatPerson; lang: "ar" | "en" }) {
  const { t } = useI18n();
  if (!p.sessions.length) return <span className="text-[12.5px] text-muted">{t("stats.noDuties")}</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {p.sessions.map((x, i) => (
        <span key={i} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1 text-[12px]">
          <PeriodIcon p={x.period} className="size-3.5" />
          <span>{x.day ? `${weekday(x.day, lang)} ${dayShort(x.day)}` : t("ses.noDay")}</span>
          <span className="text-muted">· {x.start_time ? <span dir="ltr" className="tabular">{hoursText(x)}</span> : t(periodKey(x.period))} · {x.hall}</span>
          {x.head && <Crown className="size-3.5 text-accent-strong dark:text-accent" />}
        </span>
      ))}
    </div>
  );
}
