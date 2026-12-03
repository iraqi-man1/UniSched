import { useEffect, useMemo, useRef, useState } from "react";
import { FileDown, FileSpreadsheet, FileText, IdCard, ImagePlus, Minus, Plus, RotateCcw, Table2, Trash2, Users, ZoomIn, ZoomOut } from "lucide-react";
import { api } from "../lib/engine";
import { errorText, useI18n, type Key } from "../lib/i18n";
import { useAsync, useDataChanged } from "../lib/useAsync";
import { cn, debounce } from "../lib/utils";
import { downloadBase64, pickFileBrowser, pickSavePath, readAsDataURL } from "../lib/files";
import type { ReportKind, ReportSettings } from "../lib/types";
import { Card, Page, PageHeader } from "../components/ui/card";
import { SessionBar } from "../components/SessionBar";
import { Button, Spinner } from "../components/ui/button";
import { Field, Input, Textarea } from "../components/ui/input";
import { NumberField, Segmented, Switch } from "../components/ui/controls";
import { Select } from "../components/ui/select";
import { useConfirm } from "../components/ui/dialog";
import { useToast } from "../components/ui/toast";
import { Skeleton } from "../components/ui/misc";

const KINDS: { id: ReportKind; icon: typeof Table2 }[] = [
  { id: "distribution", icon: Table2 },
  { id: "cards", icon: IdCard },
  { id: "staff", icon: Users },
];
const COLORS = ["#1f5a3d", "#2e7d57", "#1c4180", "#8a4108", "#2c323c", "#7a1f2b"];
type Tab = "branding" | "content" | "signatures" | "layout";

export default function ReportsPage() {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const [kind, setKind] = useState<ReportKind>(() => (sessionStorage.getItem("unisched.repKind") as ReportKind) || "distribution");
  useEffect(() => sessionStorage.setItem("unisched.repKind", kind), [kind]);
  const [tab, setTab] = useState<Tab>("branding");
  const loaded = useAsync(() => api.reports.settings());
  const [s, setS] = useState<ReportSettings | null>(null);
  useEffect(() => { if (loaded.data && !s) setS(loaded.data); }, [loaded.data, s]);

  // preview
  const [pages, setPages] = useState<string[] | null>(null);
  const [total, setTotal] = useState(0);
  const [pvErr, setPvErr] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [zoom, setZoom] = useState(100);
  const token = useRef(0);
  const render = useMemo(() => debounce(async (k: ReportKind, st: ReportSettings) => {
    const my = ++token.current;
    setRendering(true);
    try {
      const { logos: _l, ...plain } = st;
      void _l;
      const r = await api.reports.preview(k, plain, 8);
      if (my === token.current) { setPages(r.pages); setTotal(r.total); setPvErr(null); }
    } catch (e) {
      if (my === token.current) { setPages([]); setPvErr(errorText(t, e)); }
    } finally { if (my === token.current) setRendering(false); }
  }, 450), [t]);
  useEffect(() => { if (s) render(kind, s); }, [kind, s, render]);
  useDataChanged(() => { if (s) render(kind, s); });

  // autosave settings
  const persist = useMemo(() => debounce((st: ReportSettings) => {
    const { logos: _l, ...plain } = st;
    void _l;
    api.reports.save(plain).catch((e) => toast.fail(e));
  }, 600), [toast]);
  const update = (patch: Partial<ReportSettings>) => setS((o) => { if (!o) return o; const n = { ...o, ...patch }; persist(n); return n; });

  const exportDoc = async (format: "pdf" | "docx") => {
    const names: Record<ReportKind, string> = { distribution: "توزيع-المراقبين", cards: "بطاقات-القاعات", staff: "قائمة-الملاك" };
    const ext = format === "pdf" ? "pdf" : "docx";
    try {
      const path = await pickSavePath(`${names[kind]}.${ext}`, [{ name: format === "pdf" ? "PDF" : "Word", extensions: [ext] }]);
      if (path === undefined) return;
      const r = await api.reports.export(kind, format, path ?? undefined);
      if (r.base64) downloadBase64(r.file_name, r.base64, format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      toast.success(t("rep.exported", { name: r.file_name }));
    } catch (e) { toast.fail(e); }
  };
  const exportExcel = async () => {
    try {
      const path = await pickSavePath("UniSched.xlsx", [{ name: "Excel", extensions: ["xlsx"] }]);
      if (path === undefined) return;
      const r = await api.reports.exportExcel(path ?? undefined);
      if (r.base64) downloadBase64(r.file_name, r.base64);
      toast.success(t("rep.exported", { name: r.file_name ?? "xlsx" }));
    } catch (e) { toast.fail(e); }
  };

  const setLogo = async (slot: "logo" | "logo2") => {
    const f = await pickFileBrowser("image/png,image/jpeg");
    if (!f) return;
    try {
      const st = await api.reports.setLogo(slot, await readAsDataURL(f));
      setS((o) => (o ? { ...o, logos: st.logos } : o));
    } catch (e) { toast.fail(e); }
  };
  const removeLogo = async (slot: "logo" | "logo2") => {
    const st = await api.reports.setLogo(slot, null);
    setS((o) => (o ? { ...o, logos: st.logos } : o));
  };

  return (
    <Page className="max-w-none">
      <PageHeader title={t("page.reports")} subtitle={t("rep.subtitle")} actions={<>
        <Button onClick={exportExcel}><FileSpreadsheet />{t("rep.exportExcel")}</Button>
        <Button onClick={() => exportDoc("docx")} title={t("rep.wordHint")}><FileText />{t("rep.exportWord")}</Button>
        <Button variant="primary" onClick={() => exportDoc("pdf")}><FileDown />{t("rep.exportPdf")}</Button>
      </>} />

      <SessionBar className="mb-4" />

      <div className="grid gap-4 xl:grid-cols-[26rem_minmax(0,1fr)]">
        <div className="grid content-start gap-4">
          {/* document kind */}
          <div className="grid gap-2">
            {KINDS.map(({ id, icon: Icon }) => (
              <button key={id} onClick={() => setKind(id)}
                className={cn("u-press flex items-center gap-3 rounded-lg border bg-surface p-3 text-start transition-colors",
                  kind === id ? "border-accent ring-1 ring-accent" : "border-border hover:border-border-strong")}>
                <span className={cn("grid size-9 place-items-center rounded-md", kind === id ? "bg-brand text-brand-fg" : "bg-surface-2 text-muted")}><Icon className="size-[18px]" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-semibold">{t(`rep.kind.${id}` as Key)}</span>
                  <span className="block truncate text-[12px] text-muted">{t(`rep.kindHint.${id}` as Key)}</span>
                </span>
              </button>
            ))}
          </div>

          <Card className="overflow-hidden">
            <div className="border-b border-border p-2">
              <Segmented<Tab> className="w-full [&>button]:flex-1 [&>button]:justify-center" value={tab} onChange={setTab} options={[
                { value: "branding", label: t("rep.branding") }, { value: "content", label: t("rep.content") },
                { value: "signatures", label: t("rep.signatures") }, { value: "layout", label: t("rep.layout") },
              ]} />
            </div>
            {!s ? <div className="grid gap-3 p-5"><Skeleton className="h-9" /><Skeleton className="h-9" /><Skeleton className="h-24" /></div> : (
              <div key={tab} className="u-swap grid gap-5 p-5">
                {tab === "branding" && <>
                  {/* the two logo boxes share rows, so their labels, boxes and notes line up */}
                  <div className="grid grid-cols-2 grid-rows-[auto_7rem_auto] gap-x-3 gap-y-1.5">
                    {(["logo", "logo2"] as const).map((slot) => (
                      <div key={slot} className="row-span-3 grid grid-rows-subgrid">
                        <span className="text-[13px] font-medium">{t(slot === "logo" ? "rep.logo" : "rep.logo2")}</span>
                        <button onClick={() => setLogo(slot)} className="u-press grid h-28 place-items-center overflow-hidden rounded-lg border-2 border-dashed border-border-strong/70 bg-surface-2/50 hover:border-accent">
                          {s.logos[slot] ? <img src={s.logos[slot]} alt="" className="max-h-24 max-w-[90%] object-contain" /> : (
                            <span className="grid justify-items-center gap-1 text-[12px] text-muted"><ImagePlus className="size-6" />{t("rep.chooseImage")}</span>
                          )}
                        </button>
                        <div className="min-h-8">
                          {s.logos[slot] ? <Button size="sm" variant="ghost" className="-ms-3" onClick={() => removeLogo(slot)}><Trash2 />{t("rep.removeLogo")}</Button>
                            : <p className="text-xs text-muted">{t(slot === "logo" ? "rep.logoHint" : "rep.logo2Hint")}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                  <Field label={t("rep.logoPosition")} hint={t("rep.logoPositionHint")}>
                    <Segmented<ReportSettings["logo_position"]> className="w-full [&>button]:flex-1 [&>button]:justify-center" value={s.logo_position} onChange={(v) => update({ logo_position: v })} options={[
                      { value: "right", label: t("rep.posRight") }, { value: "center", label: t("rep.posCenter") }, { value: "left", label: t("rep.posLeft") },
                    ]} />
                  </Field>
                  <Lines label={t("rep.headerStart")} hint={t("rep.headerStartHint")} value={s.header_right} onChange={(v) => update({ header_right: v })} />
                  <Lines label={t("rep.headerEnd")} hint={t("rep.headerEndHint")} value={s.header_left} onChange={(v) => update({ header_left: v })} />
                </>}

                {tab === "content" && <>
                  <Field label={t("rep.title")}>{(i) => <Input id={i} value={s.title} onChange={(e) => update({ title: e.target.value })} />}</Field>
                  <Field label={t("rep.subtitle2")}>{(i) => <Input id={i} value={s.subtitle} placeholder={t("rep.subtitleHint")} onChange={(e) => update({ subtitle: e.target.value })} />}</Field>
                  <Field label={t("rep.dateText")}>{(i) => <Input id={i} value={s.date_text} onChange={(e) => update({ date_text: e.target.value })} />}</Field>
                  <Field label={t("rep.notesText")}>{(i) => <Textarea id={i} value={s.notes} onChange={(e) => update({ notes: e.target.value })} />}</Field>
                  {kind === "staff" && (
                    <Field label={t("rep.staffFilter")}>
                      <Select<ReportSettings["staff_filter"]> value={s.staff_filter} onChange={(v) => update({ staff_filter: v })} options={[
                        { value: "all", label: t("all") }, { value: "available", label: t("staff.available") },
                        { value: "exempt", label: t("staff.exempt") }, { value: "assigned", label: t("staff.assigned") },
                      ]} />
                    </Field>
                  )}
                </>}

                {tab === "signatures" && <>
                  {s.signatures.map((g, i) => (
                    <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
                      <Field label={i === 0 ? t("rep.sigTitle") : undefined}>{(id) => <Input id={id} value={g.title} onChange={(e) => update({ signatures: s.signatures.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />}</Field>
                      <Field label={i === 0 ? t("rep.sigName") : undefined}>{(id) => <Input id={id} value={g.name} onChange={(e) => update({ signatures: s.signatures.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />}</Field>
                      <Button size="icon" variant="ghost" aria-label={t("remove")} onClick={() => update({ signatures: s.signatures.filter((_, j) => j !== i) })}><Minus /></Button>
                    </div>
                  ))}
                  <Button variant="subtle" className="justify-self-start" disabled={s.signatures.length >= 5} onClick={() => update({ signatures: [...s.signatures, { title: "", name: "" }] })}><Plus />{t("rep.addSignature")}</Button>
                </>}

                {tab === "layout" && <>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-5">
                    <Field label={t("rep.orientation")}>
                      <Segmented className="w-full [&>button]:flex-1 [&>button]:justify-center" value={s.orientation} onChange={(v) => update({ orientation: v })} options={[{ value: "portrait", label: t("rep.portrait") }, { value: "landscape", label: t("rep.landscape") }]} />
                    </Field>
                    <Field label={t("rep.lang")}>
                      <Segmented className="w-full [&>button]:flex-1 [&>button]:justify-center" value={s.lang} onChange={(v) => update({ lang: v })} options={[{ value: "ar", label: "العربية" }, { value: "en", label: "English" }]} />
                    </Field>
                    <Field label={t("rep.fontSize")}><NumberField className="w-full justify-between" value={s.font_size} onChange={(v) => update({ font_size: v })} min={8} max={14} /></Field>
                    <Field label={t("rep.color")}>
                      <div role="radiogroup" className="flex h-9 items-center justify-between rounded-md border border-border bg-surface-2 px-2">
                        {COLORS.map((c) => (
                          <button key={c} role="radio" aria-checked={s.accent === c} aria-label={c} onClick={() => update({ accent: c })}
                            className={cn("u-press size-5 rounded-full ring-offset-2 ring-offset-surface-2 transition-shadow", s.accent === c ? "ring-2 ring-fg" : "hover:ring-2 hover:ring-border-strong")} style={{ background: c }} />
                        ))}
                      </div>
                    </Field>
                  </div>
                  <div className="grid gap-3 border-t border-border pt-5">
                    <Switch checked={s.show_session} onChange={(v) => update({ show_session: v })} label={t("rep.showSession")} />
                    <Switch checked={s.group_by_location} onChange={(v) => update({ group_by_location: v })} label={t("rep.groupByLocation")} />
                    <Switch checked={s.show_structure} onChange={(v) => update({ show_structure: v })} label={t("rep.showStructure")} />
                    <Switch checked={s.show_seats} onChange={(v) => update({ show_seats: v })} label={t("rep.showSeats")} />
                    <Switch checked={s.show_roles} onChange={(v) => update({ show_roles: v })} label={t("rep.showRoles")} />
                    <Switch checked={s.sign_column} onChange={(v) => update({ sign_column: v })} label={t("rep.signColumn")} />
                    <Switch checked={s.page_numbers} onChange={(v) => update({ page_numbers: v })} label={t("rep.pageNumbers")} />
                  </div>
                  <Button variant="ghost" className="-ms-4 justify-self-start text-muted" onClick={async () => {
                    if (!(await confirm({ title: t("rep.resetAll"), body: t("rep.resetConfirm"), confirm: t("reset") }))) return;
                    setS(await api.reports.reset());
                  }}><RotateCcw />{t("rep.resetAll")}</Button>
                </>}
              </div>
            )}
          </Card>
        </div>

        {/* preview */}
        <Card className="flex min-h-[70vh] flex-col overflow-hidden">
          <div className="flex items-center gap-3 border-b border-border px-4 py-2.5">
            <span className="text-[13.5px] font-semibold">{t("rep.preview")}</span>
            {rendering && <Spinner className="text-muted" />}
            {!!total && <span className="text-[12px] text-muted">{t("rep.pages", { n: total })}</span>}
            <div className="ms-auto flex items-center gap-1">
              <Button size="iconSm" variant="ghost" aria-label="-" onClick={() => setZoom((z) => Math.max(50, z - 10))}><ZoomOut /></Button>
              <span dir="ltr" className="tabular w-11 text-center text-[12px] text-muted">{zoom}%</span>
              <Button size="iconSm" variant="ghost" aria-label="+" onClick={() => setZoom((z) => Math.min(160, z + 10))}><ZoomIn /></Button>
            </div>
          </div>
          <div className="flex-1 overflow-auto bg-canvas p-6">
            {pages === null ? <Skeleton className="mx-auto aspect-[1/1.414] w-full max-w-[640px] bg-surface" /> : pvErr ? (
              <div className="grid h-full place-items-center text-[13px] text-muted">{pvErr}</div>
            ) : (
              <div className={cn("grid justify-items-center gap-6 transition-opacity", rendering && "opacity-60")}>
                {pages.map((src, i) => (
                  <img key={i} src={src} alt={`${i + 1}`} className="u-rise rounded-sm bg-white shadow-[0_8px_30px_-12px_rgb(0_0_0/0.35)]"
                    style={{ width: `${(s?.orientation === "landscape" ? 900 : 640) * zoom / 100}px`, maxWidth: "none", ["--i" as string]: i }} />
                ))}
                {total > pages.length && <span className="text-[12px] text-muted">+{total - pages.length}</span>}
              </div>
            )}
          </div>
        </Card>
      </div>
    </Page>
  );
}

function Lines({ label, hint, value, onChange }: { label: string; hint: string; value: string[]; onChange: (v: string[]) => void }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-1.5">
      <span className="text-[13px] font-medium">{label}</span>
      {value.map((line, i) => (
        <div key={i} className="flex gap-2">
          <Input value={line} placeholder={i === 0 ? hint : ""} onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))} />
          <Button size="icon" variant="ghost" aria-label={t("remove")} onClick={() => onChange(value.filter((_, j) => j !== i))}><Minus /></Button>
        </div>
      ))}
      <Button size="sm" variant="ghost" className="-ms-3 justify-self-start text-accent-strong dark:text-accent" disabled={value.length >= 6} onClick={() => onChange([...value, ""])}><Plus />{t("rep.addLine")}</Button>
    </div>
  );
}
