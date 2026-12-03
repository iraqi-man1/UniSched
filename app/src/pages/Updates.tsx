import { useEffect, useState } from "react";
import { ArrowDownCircle, CheckCircle2, ChevronDown, ExternalLink, RefreshCw, ShieldCheck, WifiOff } from "lucide-react";
import { api, EngineError } from "../lib/engine";
import { useI18n, type Key } from "../lib/i18n";
import { usePrefs } from "../lib/prefs";
import { publishUpdate, useUpdateInfo } from "../lib/updates";
import { cn, fmtBytes, isTauri } from "../lib/utils";
import { openExternal } from "../lib/files";
import type { DownloadStatus } from "../lib/types";
import { Card, CardHeader, Page, PageHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Switch } from "../components/ui/controls";
import { Skeleton } from "../components/ui/misc";
import { VERSION } from "../lib/version";

export default function UpdatesPage() {
  const { t } = useI18n();
  const { autoUpdate, set } = usePrefs();
  const info = useUpdateInfo();
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<EngineError | null>(null);
  const [dl, setDl] = useState<DownloadStatus>({ state: "idle" });
  const [details, setDetails] = useState(false);

  const check = async (force = true) => {
    setChecking(true);
    setErr(null);
    try { publishUpdate(await api.updates.check(force)); localStorage.setItem("unisched.updateCheckedAt", String(Date.now())); }
    catch (e) { setErr(e as EngineError); } finally { setChecking(false); }
  };
  useEffect(() => { if (!info) check(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.updates.status().then(setDl).catch(() => {}); }, []);
  useEffect(() => {
    if (dl.state !== "downloading" && dl.state !== "verifying") return;
    const i = setInterval(() => api.updates.status().then(setDl), 400);
    return () => clearInterval(i);
  }, [dl.state]);

  const install = async () => {
    if (!isTauri() || !dl.file) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("install_update", { fileName: dl.file });
  };
  const pct = dl.total ? Math.round(((dl.done ?? 0) / dl.total) * 100) : 0;
  const KNOWN = ["offline", "rate_limited", "certificate", "dns", "timeout", "blocked", "checksum"];
  const errMsg = (code?: string) => (code && KNOWN.includes(code) ? t(`upd.err.${code}` as Key) : t("upd.err.other"));

  return (
    <Page>
      <PageHeader title={t("page.updates")} subtitle={t("upd.subtitle")} actions={
        <Button onClick={() => openExternal(info?.page ?? "https://github.com/iraqi-man1/UniSched/releases")}><ExternalLink />{t("upd.openPage")}</Button>
      } />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-start gap-4">
          <Card className="u-rise p-6">
            <div className="flex flex-wrap items-center gap-5">
              <img src="/icon.svg" alt="" className="size-16" />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] text-muted">{t("upd.current")}</div>
                <div dir="ltr" className="text-start font-kufi text-2xl font-bold">v{VERSION}</div>
                <div className="mt-1 flex items-center gap-1.5 text-[13px]">
                  {checking ? <span className="text-muted">{t("upd.checking")}</span>
                    : err ? <span className="inline-flex items-center gap-1.5 text-warning"><WifiOff className="size-4" />{errMsg(err.code)}</span>
                    : info?.available ? <span className="inline-flex items-center gap-1.5 font-semibold text-accent"><ArrowDownCircle className="size-4" />{t("upd.available", { v: info.latest?.version })}</span>
                    : info ? <span className="inline-flex items-center gap-1.5 text-success"><CheckCircle2 className="size-4" />{t("upd.upToDate")}</span> : null}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button loading={checking} onClick={() => check(true)}><RefreshCw />{t("upd.check")}</Button>
                {info?.available && dl.state === "idle" && <Button variant="primary" onClick={async () => setDl(await api.updates.download())}><ArrowDownCircle />{t("upd.download")}</Button>}
                {dl.state === "ready" && <Button variant="primary" onClick={install}><ShieldCheck />{t("upd.install")}</Button>}
              </div>
            </div>
            {(dl.state === "downloading" || dl.state === "verifying") && (
              <div className="mt-5">
                <div className="mb-1.5 flex justify-between text-[12px] text-muted">
                  <span>{dl.state === "verifying" ? t("upd.verifying") : t("upd.downloading", { p: pct })}</span>
                  <span dir="ltr">{fmtBytes(dl.done ?? 0)}{dl.total ? ` / ${fmtBytes(dl.total)}` : ""}</span>
                </div>
                <div className="relative h-2 overflow-hidden rounded-full bg-surface-2">
                  <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${dl.state === "verifying" ? 100 : pct}%` }} />
                  <div className="u-shimmer-gold absolute inset-0 opacity-70" />
                </div>
              </div>
            )}
            {dl.state === "error" && <p className="mt-4 text-[13px] text-danger">{errMsg(dl.error?.code)}</p>}
            {err && (
              <div className="mt-4">
                <button onClick={() => setDetails((d) => !d)} className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
                  <ChevronDown className={cn("size-3.5 transition-transform", details && "rotate-180")} />{t("upd.details")}
                </button>
                {details && <pre dir="ltr" className="mt-2 max-h-32 overflow-auto rounded-md bg-surface-2 p-3 text-start text-[11px] text-muted">{err.message}{"\n"}{JSON.stringify(err.data, null, 1)}</pre>}
              </div>
            )}
          </Card>

          <Card className="u-rise">
            <CardHeader title={t("upd.releases")} />
            <div className="divide-y divide-border">
              {checking && !info && <div className="grid gap-3 p-5"><Skeleton className="h-5 w-40" /><Skeleton className="h-16" /></div>}
              {info && !info.releases.length && <p className="p-5 text-[13px] text-muted">{t("upd.noReleases")}</p>}
              {info?.releases.map((r) => (
                <div key={r.version} className="p-5">
                  <div className="mb-2 flex items-center gap-2">
                    <span dir="ltr" className="font-semibold">v{r.version}</span>
                    {r.version === VERSION && <Badge tone="accent">{t("upd.current")}</Badge>}
                    {r.date && <span className="text-[12px] text-muted">{new Date(r.date).toLocaleDateString()}</span>}
                  </div>
                  <div dir="auto" className="whitespace-pre-wrap text-[13px] leading-relaxed text-muted">{r.notes.replace(/^#+\s*/gm, "")}</div>
                </div>
              ))}
            </div>
          </Card>
        </div>
        <Card className="u-rise h-fit p-5">
          <Switch checked={autoUpdate} onChange={(v) => set("autoUpdate", v)} label={t("upd.auto")} hint={t("upd.autoHint")} />
          {info && <p className="mt-4 text-[12px] text-muted">{t("upd.lastChecked", { t: new Date(info.checked_at * 1000).toLocaleString() })}</p>}
        </Card>
      </div>
    </Page>
  );
}
