import { useState } from "react";
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, FileText, Shuffle, Sparkles, TriangleAlert, Users, Armchair, UserCheck } from "lucide-react";
import { api } from "../lib/engine";
import { activityText, useI18n, type Key } from "../lib/i18n";
import { navigate } from "../lib/router";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn, fmtDate } from "../lib/utils";
import { ROLES } from "../lib/types";
import { Card, CardHeader, Page, PageHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { CountUp, EmptyState, Skeleton } from "../components/ui/misc";
import { useToast } from "../components/ui/toast";

export default function Dashboard() {
  const { t, lang, dir } = useI18n();
  const toast = useToast();
  const { data, reload } = useAsync(() => api.dashboard());
  useDataChanged(reload);
  const [busy, setBusy] = useState(false);
  const Fwd = dir === "rtl" ? ArrowLeft : ArrowRight;

  const tryExample = async () => {
    setBusy(true);
    try {
      const r = await api.demo();
      toast.success(t("exampleLoaded", r));
      dataChanged();
    } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };

  const example = <Button variant="subtle" loading={busy} onClick={tryExample}><Sparkles />{t("tryExample")}</Button>;

  if (!data) {
    return (
      <Page>
        <PageHeader title={t("page.dashboard")} subtitle={t("dash.subtitle")} />
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      </Page>
    );
  }

  if (data.empty) {
    return (
      <Page>
        <PageHeader title={t("page.dashboard")} subtitle={t("dash.subtitle")} />
        <Card>
          <EmptyState icon={<Sparkles />} title={t("dash.emptyTitle")} body={t("dash.emptyBody")}
            action={<>{example}<Button variant="primary" onClick={() => navigate("staff")}><Users />{t("staff.add")}</Button></>} />
          <div className="grid gap-4 border-t border-border p-5 md:grid-cols-3">
            {([["dash.step1", Users, "staff"], ["dash.step2", Building2, "halls"], ["dash.step3", Shuffle, "distribution"]] as const).map(([k, Icon, p], i) => (
              <button key={k} onClick={() => navigate(p)} style={{ ["--i" as string]: i }}
                className="u-rise u-lift flex items-center gap-3 rounded-lg border border-border bg-surface p-4 text-start">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft font-bold text-accent">{i + 1}</span>
                <span className="flex-1 text-[13.5px]">{t(k)}</span>
                <Icon className="size-4 text-muted" />
              </button>
            ))}
          </div>
        </Card>
      </Page>
    );
  }

  const d = data.distribution;
  const pct = d.needed ? Math.round((d.filled / d.needed) * 100) : 0;
  const stats = [
    { icon: Users, label: t("dash.staff"), value: data.staff, sub: t("dash.exempt", { n: data.exempt }), page: "staff" as const },
    { icon: Building2, label: t("dash.halls"), value: data.halls, sub: t("dash.inLocations", { n: data.locations }), page: "halls" as const },
    { icon: Armchair, label: t("dash.seats"), value: data.seats, sub: "", page: "halls" as const },
    { icon: UserCheck, label: t("dash.filled"), value: d.filled, sub: t("dash.ofNeeded", { n: d.needed }), page: "distribution" as const },
  ];

  return (
    <Page>
      <PageHeader title={t("page.dashboard")} subtitle={t("dash.subtitle")} actions={example} />

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {stats.map((s, i) => (
          <button key={s.label} onClick={() => navigate(s.page)} style={{ ["--i" as string]: i }}
            className="u-rise u-lift rounded-lg border border-border bg-surface p-5 text-start">
            <div className="flex items-center gap-2 text-[13px] text-muted"><s.icon className="size-4" />{s.label}</div>
            <CountUp value={s.value} className="mt-2 block text-[28px] font-bold leading-tight" />
            <div className="mt-0.5 h-4 text-xs text-muted">{s.sub}</div>
          </button>
        ))}
      </div>

      {/* readiness */}
      <Card className="u-rise mt-4 overflow-hidden" style={{ ["--i" as string]: 4 }}>
        <div className="flex flex-wrap items-center gap-4 p-5">
          <span className={cn("grid size-10 place-items-center rounded-full",
            d.needed && !d.open ? "bg-success-soft text-success" : d.shortfall ? "bg-warning-soft text-warning" : "bg-accent-soft text-accent")}>
            {d.needed && !d.open ? <CheckCircle2 className="size-5" /> : d.shortfall ? <TriangleAlert className="size-5" /> : <Shuffle className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[14.5px] font-semibold">
              {d.needed && !d.open ? t("dash.ready") : d.shortfall ? t("dash.shortfall", { n: d.shortfall }) : t("dash.openN", { n: d.open })}
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2">
              <div className="u-grow-x h-full rounded-full bg-accent" style={{ width: `${pct}%`, ["--origin" as string]: dir === "rtl" ? "right" : "left" }} />
            </div>
          </div>
          <span dir="ltr" className="tabular text-[22px] font-bold">{pct}%</span>
          <div className="flex gap-2">
            <Button variant={d.open ? "primary" : "secondary"} onClick={() => navigate("distribution")}><Shuffle />{t("dash.goDistribute")}</Button>
            <Button variant={d.open ? "secondary" : "primary"} onClick={() => navigate("reports")}><FileText />{t("dash.goPrint")}</Button>
          </div>
        </div>
      </Card>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="u-rise xl:col-span-2" style={{ ["--i" as string]: 5 }}>
          <CardHeader title={t("dash.hallFill")} description={t("dash.hallFillHint")}
            actions={<Button size="sm" variant="ghost" onClick={() => navigate("distribution")}>{t("page.distribution")}<Fwd /></Button>} />
          <div className="grid max-h-[420px] gap-2.5 overflow-auto p-5">
            {data.hall_fill.map((h, i) => {
              const full = h.filled >= h.proctors_needed;
              const w = h.proctors_needed ? (h.filled / h.proctors_needed) * 100 : 100;
              return (
                <button key={h.id} onClick={() => navigate("distribution", h.id)} className="group grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-start">
                  <span className="truncate text-[13px]">
                    {h.name}{h.location_name && <span className="text-muted"> · {h.location_name}</span>}
                  </span>
                  <span className="h-2.5 overflow-hidden rounded-full bg-surface-2">
                    <span className={cn("u-grow-x block h-full rounded-full", full ? "bg-accent" : "bg-warning")}
                      style={{ width: `${w}%`, animationDelay: `${Math.min(i * 30, 300)}ms`, ["--origin" as string]: dir === "rtl" ? "right" : "left" }} />
                  </span>
                  <span dir="ltr" className="tabular w-10 text-end text-xs text-muted">{h.filled}/{h.proctors_needed}</span>
                </button>
              );
            })}
          </div>
        </Card>

        <div className="grid content-start gap-4">
          <Card className="u-rise" style={{ ["--i" as string]: 6 }}>
            <CardHeader title={t("dash.byRole")} />
            <div className="grid gap-3 p-5">
              {ROLES.map((r) => {
                const n = data.roles[r];
                const max = Math.max(1, ...Object.values(data.roles));
                return (
                  <div key={r} className="grid grid-cols-[7rem_1fr_2rem] items-center gap-3 text-[13px]">
                    <span>{t(`role.${r}` as Key)}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-surface-2">
                      <span className="u-grow-x block h-full rounded-full bg-accent/70" style={{ width: `${(n / max) * 100}%`, ["--origin" as string]: dir === "rtl" ? "right" : "left" }} />
                    </span>
                    <span className="tabular text-end text-muted">{n}</span>
                  </div>
                );
              })}
            </div>
          </Card>
          <Card className="u-rise" style={{ ["--i" as string]: 7 }}>
            <CardHeader title={t("dash.recent")} />
            <div className="grid gap-0.5 p-3">
              {!data.recent.length && <p className="p-2 text-[13px] text-muted">{t("dash.noActivity")}</p>}
              {data.recent.map((a, i) => (
                <div key={i} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px]">
                  <span className="size-1.5 shrink-0 rounded-full bg-accent" />
                  <span className="min-w-0 flex-1 truncate" dir="auto">{activityText(t, a.action, a.detail)}</span>
                  <span className="shrink-0 text-[11px] text-muted">{fmtDate(a.at, lang)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </Page>
  );
}
