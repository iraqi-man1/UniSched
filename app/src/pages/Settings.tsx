import { useState } from "react";
import { Archive, Database, FolderOpen, GripVertical, History, Languages, Lock, Monitor, Moon, Palette, PanelTop, RotateCcw, Sun, Trash2, Upload, Info, Minus, Plus } from "lucide-react";
import { api } from "../lib/engine";
import { activityText, useI18n, type Key } from "../lib/i18n";
import { usePrefs, LOCKED, type NavPos } from "../lib/prefs";
import { dataChanged, useAsync } from "../lib/useAsync";
import { cn, fmtDate } from "../lib/utils";
import { downloadBase64, pickFileBrowser, pickSavePath, readAsDataURL } from "../lib/files";
import type { PageId } from "../lib/router";
import { Card, CardHeader, Page, PageHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Field } from "../components/ui/input";
import { Segmented, Switch } from "../components/ui/controls";
import { Dialog, useConfirm } from "../components/ui/dialog";
import { useToast } from "../components/ui/toast";
import { PAGE_ICONS } from "../components/shell/nav-items";
import { VERSION } from "../lib/version";

export default function SettingsPage() {
  const { t, lang, setLang } = useI18n();
  const p = usePrefs();
  const toast = useToast();
  const confirm = useConfirm();
  const info = useAsync(() => api.systemInfo());
  const [log, setLog] = useState(false);

  const backup = async () => {
    try {
      const path = await pickSavePath(`UniSched-${new Date().toISOString().slice(0, 10)}.unisched`, [{ name: "UniSched", extensions: ["unisched"] }]);
      if (path === undefined) return;
      const r = await api.data.backup(path ?? undefined);
      if (r.base64) downloadBase64(r.file_name, r.base64);
      toast.success(t("set.backedUp"));
    } catch (e) { toast.fail(e); }
  };
  const restore = async () => {
    const f = await pickFileBrowser(".unisched,.db");
    if (!f) return;
    if (!(await confirm({ title: t("set.restore"), body: t("set.restoreConfirm"), confirm: t("set.restore"), danger: true }))) return;
    try {
      await api.data.restore({ data: await readAsDataURL(f) });
      dataChanged();
      toast.success(t("set.restored"));
    } catch (e) { toast.fail(e); }
  };

  return (
    <Page>
      <PageHeader title={t("page.settings")} subtitle={t("set.subtitle")} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="u-rise">
          <CardHeader icon={<Palette />} title={t("set.appearance")} />
          <div className="grid gap-5 p-5">
            <Row label={t("set.theme")}>
              <Segmented value={p.theme} onChange={(v) => p.set("theme", v)} options={[
                { value: "light", label: t("set.light"), icon: <Sun /> }, { value: "dark", label: t("set.dark"), icon: <Moon /> },
                { value: "system", label: t("set.system"), icon: <Monitor /> },
              ]} />
            </Row>
            <Row label={t("set.accent")}>
              <div className="flex gap-2">
                {([["green", "#2e7d57"], ["blue", "#2b5fb3"], ["orange", "#c25e10"], ["graphite", "#4a5363"]] as const).map(([a, c]) => (
                  <button key={a} title={t(`set.${a}` as Key)} aria-label={t(`set.${a}` as Key)} onClick={() => p.set("accent", a)}
                    className={cn("u-press grid size-8 place-items-center rounded-full border-2 transition-colors", p.accent === a ? "border-fg" : "border-transparent")}>
                    <span className="size-6 rounded-full" style={{ background: c }} />
                  </button>
                ))}
              </div>
            </Row>
            <Row label={t("set.navTone")}>
              <Segmented value={p.navTone} onChange={(v) => p.set("navTone", v)} options={[
                { value: "dark", label: t("set.navDark") }, { value: "light", label: t("set.navLight") }, { value: "accent", label: t("set.navAccent") },
              ]} />
            </Row>
            <Row label={t("set.backdrop")}>
              <Segmented value={p.backdrop} onChange={(v) => p.set("backdrop", v)} options={[
                { value: "none", label: t("set.bgNone") }, { value: "paper", label: t("set.bgPaper") }, { value: "dots", label: t("set.bgDots") }, { value: "gradient", label: t("set.bgGradient") },
              ]} />
            </Row>
            <Row label={t("set.density")}>
              <Segmented value={p.density} onChange={(v) => p.set("density", v)} options={[
                { value: "comfortable", label: t("set.comfortable") }, { value: "medium", label: t("set.medium") }, { value: "compact", label: t("set.compact") },
              ]} />
            </Row>
            <Row label={t("set.textSize")}>
              <div className="flex items-center gap-1.5">
                <Button size="iconSm" aria-label="-" disabled={p.zoom <= 80} onClick={() => p.set("zoom", Math.max(80, p.zoom - 10))}><Minus /></Button>
                <div className="flex h-8 items-center gap-[3px] px-1">
                  {[80, 90, 100, 110, 120, 130, 140].map((z) => (
                    <button key={z} aria-label={`${z} %`} onClick={() => p.set("zoom", z)}
                      className={cn("w-3 rounded-sm transition-all", z <= p.zoom ? "bg-accent" : "bg-border-strong/60")} style={{ height: 8 + (z - 80) / 4 }} />
                  ))}
                </div>
                <Button size="iconSm" aria-label="+" disabled={p.zoom >= 140} onClick={() => p.set("zoom", Math.min(140, p.zoom + 10))}><Plus /></Button>
                <span dir="ltr" className="tabular w-12 text-center text-[13px] text-muted">{p.zoom} %</span>
              </div>
            </Row>
            <Row label={t("set.motion")}>
              <Segmented value={p.motion} onChange={(v) => p.set("motion", v)} options={[{ value: "system", label: t("set.motionSystem") }, { value: "reduce", label: t("set.motionReduce") }]} />
            </Row>
          </div>
        </Card>

        <NavCard />

        <Card className="u-rise">
          <CardHeader icon={<Languages />} title={t("set.language")} />
          <div className="p-5">
            <Segmented value={lang} onChange={setLang} options={[{ value: "ar", label: "العربية" }, { value: "en", label: "English" }]} />
          </div>
        </Card>

        <Card className="u-rise">
          <CardHeader icon={<Database />} title={t("set.data")} />
          <div className="grid gap-4 p-5">
            <div className="flex flex-wrap gap-2">
              <Button onClick={backup}><Archive />{t("set.backup")}</Button>
              <Button onClick={restore}><Upload />{t("set.restore")}</Button>
              <Button variant="ghost" onClick={() => setLog(true)}><History />{t("set.activity")}</Button>
            </div>
            <p className="text-[12px] text-muted">{t("set.backupHint")}</p>
            <Field label={t("set.dataFolder")}>
              <div dir="ltr" className="flex items-center gap-2 rounded-md bg-surface-2 px-3 py-2 text-[12px] text-muted">
                <FolderOpen className="size-4 shrink-0" /><span className="truncate">{String(info.data?.data_dir ?? "…")}</span>
              </div>
            </Field>
            <Button variant="danger" className="justify-self-start" onClick={async () => {
              if (!(await confirm({ title: t("set.resetData"), body: t("set.resetDataConfirm"), confirm: t("delete"), danger: true }))) return;
              try { await api.data.reset(); dataChanged(); toast.success(t("set.resetDone")); } catch (e) { toast.fail(e); }
            }}><Trash2 />{t("set.resetData")}</Button>
          </div>
        </Card>

        <Card className="u-rise xl:col-span-2">
          <CardHeader icon={<Info />} title={t("set.about")} />
          <div className="flex flex-wrap items-center gap-5 p-5">
            <img src="/icon.svg" alt="" className="size-16" />
            <div className="grid gap-0.5">
              <span className="font-kufi text-lg font-bold">UniSched</span>
              <span className="text-[13px] text-muted">{t("tagline")} · <span dir="ltr">{t("set.version", { v: VERSION })}</span></span>
              <span className="text-[13px]">{t("designedBy")}</span>
              <span className="text-[12px] text-muted">{t("set.licences")}</span>
            </div>
          </div>
        </Card>
      </div>
      <ActivityDialog open={log} onClose={() => setLog(false)} />
    </Page>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-[13px] font-medium">{label}</span>
      {children}
    </div>
  );
}

function NavCard() {
  const { t } = useI18n();
  const { nav, setNav, resetNav } = usePrefs();
  const [dragging, setDragging] = useState<PageId | null>(null);
  const [hover, setHover] = useState<NavPos | null>(null);

  const reorder = (from: PageId, to: PageId) => {
    if (from === to) return;
    const order = nav.order.filter((p) => p !== from);
    order.splice(order.indexOf(to), 0, from);
    setNav({ order });
  };

  // live preview: drag the bar to an edge
  const zones: { pos: NavPos; cls: string }[] = [
    { pos: "top", cls: "inset-x-0 top-0 h-1/3" },
    { pos: "start", cls: "inset-y-0 start-0 w-1/3" },
    { pos: "end", cls: "inset-y-0 end-0 w-1/3" },
  ];
  const bar = { top: "inset-x-0 top-0 h-3", start: "inset-y-0 start-0 w-7", end: "inset-y-0 end-0 w-7" }[nav.position];

  return (
    <Card className="u-rise xl:row-span-2">
      <CardHeader icon={<PanelTop />} title={t("set.navigation")} description={t("set.navHint")}
        actions={<Button size="sm" variant="ghost" onClick={resetNav}><RotateCcw />{t("set.resetNav")}</Button>} />
      <div className="grid gap-5 p-5">
        <div className="relative mx-auto aspect-[16/10] w-full max-w-sm overflow-hidden rounded-lg border border-border bg-bg"
          onDragOver={(e) => e.preventDefault()} onDrop={() => { if (hover) setNav({ position: hover }); setHover(null); }}>
          {zones.map((z) => (
            <div key={z.pos} className={cn("absolute z-10", z.cls, hover === z.pos && "bg-accent/15")}
              onDragEnter={() => setHover(z.pos)} />
          ))}
          <div draggable onDragEnd={() => setHover(null)}
            className={cn("absolute z-20 cursor-grab rounded-sm bg-sidebar transition-all duration-300", bar)} />
          <div className="absolute inset-0 grid place-items-center">
            <div className="grid w-1/2 gap-1.5 opacity-60">
              <div className="h-2 w-1/2 rounded bg-border-strong" />
              <div className="h-8 rounded bg-surface" />
              <div className="grid grid-cols-2 gap-1.5"><div className="h-6 rounded bg-surface" /><div className="h-6 rounded bg-surface" /></div>
            </div>
          </div>
        </div>
        <Row label={t("set.position")}>
          <Segmented value={nav.position} onChange={(v) => setNav({ position: v })} options={[
            { value: "top", label: t("set.top") }, { value: "start", label: t("set.start") }, { value: "end", label: t("set.end") },
          ]} />
        </Row>
        <Row label={t("set.size")}>
          <Segmented value={nav.size} onChange={(v) => setNav({ size: v })} options={[
            { value: "full", label: t("set.full") }, { value: "icons", label: t("set.icons") }, { value: "autohide", label: t("set.autohide") },
          ]} />
        </Row>
        <Switch checked={nav.focusButton} onChange={(v) => setNav({ focusButton: v })} label={t("set.focusButton")} />
        <div>
          <div className="mb-1 text-[13px] font-medium">{t("set.pages")}</div>
          <p className="mb-2 text-[12px] text-muted">{t("set.pagesHint")}</p>
          <div className="grid gap-1">
            {nav.order.map((pid) => {
              const Icon = PAGE_ICONS[pid];
              const locked = LOCKED.includes(pid);
              const hidden = nav.hidden.includes(pid);
              return (
                <div key={pid} draggable onDragStart={() => setDragging(pid)} onDragEnd={() => setDragging(null)}
                  onDragOver={(e) => { e.preventDefault(); if (dragging) reorder(dragging, pid); }}
                  className={cn("flex h-10 items-center gap-2.5 rounded-md border border-border bg-surface px-2.5 text-[13px] transition-opacity",
                    dragging === pid && "opacity-50", hidden && "text-muted")}>
                  <GripVertical className="size-4 cursor-grab text-muted/70" />
                  <Icon className="size-4 text-muted" />
                  <span className="flex-1">{t(`page.${pid}` as Key)}</span>
                  {locked ? <Lock className="size-3.5 text-muted" /> : (
                    <Switch checked={!hidden} onChange={(v) => setNav({ hidden: v ? nav.hidden.filter((x) => x !== pid) : [...nav.hidden, pid] })} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}

function ActivityDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, lang } = useI18n();
  const log = useAsync(() => (open ? api.data.activity(200) : Promise.resolve([])), [open]);
  return (
    <Dialog open={open} onClose={onClose} title={t("set.activity")}>
      <div className="grid gap-0.5">
        {(log.data ?? []).map((a) => (
          <div key={a.id} className="flex items-center gap-3 rounded-md px-2 py-1.5 text-[12.5px] odd:bg-surface-2">
            <span dir="auto" className="min-w-0 flex-1 truncate">{activityText(t, a.action, a.detail)}</span>
            <span className="shrink-0 text-[11px] text-muted">{fmtDate(a.at, lang)}</span>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
