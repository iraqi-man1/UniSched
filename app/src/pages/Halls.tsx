import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Building2, Copy, CopyPlus, DoorOpen, FolderInput, MapPin, MoreHorizontal, Pencil,
  Merge, Plus, Rows3, Save, Scissors, Shuffle, Trash2, TriangleAlert, Undo2, UserCheck, Users, X,
} from "lucide-react";
import { api } from "../lib/engine";
import { errorText, floorLabel, FLOORS, useI18n, type Key } from "../lib/i18n";
import { navigate } from "../lib/router";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn } from "../lib/utils";
import type { Hall, HallRow, Location, MixRule, RowKind, SeatGroup } from "../lib/types";
import { Card, Page, PageHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Field, Input } from "../components/ui/input";
import { Badge } from "../components/ui/badge";
import { Checkbox, NumberField, Segmented, Switch } from "../components/ui/controls";
import { Select } from "../components/ui/select";
import { Dialog, useConfirm } from "../components/ui/dialog";
import { useToast } from "../components/ui/toast";
import { useContextMenu, type MenuEntry } from "../components/ui/contextmenu";
import { EmptyState, Skeleton } from "../components/ui/misc";
import { AutoDialog } from "./Distribution";
import { evenly, neededFor, ProctorRuleDialog, ProctorsAutoNote, sectorName, SplitDialog } from "../components/HallTools";
import { arrangeRows, clashes, cycleRows } from "../lib/rows";
import { SEAT_COLORS, SeatMap as PlanSeatMap } from "../components/SeatPlan";

/* ------------------------------------------------------------ label colours */

const HUES = ["#2e7d57", "#2b5fb3", "#c25e10", "#8a4fb8", "#b8326b", "#0f8a8a", "#8a6d12", "#4a5363"];
export function useLabelColors(rows: HallRow[][]) {
  return useMemo(() => {
    const m = new Map<string, string>();
    for (const list of rows) for (const r of list) {
      if (r.kind === "empty" || !r.label) continue;
      const k = `${r.kind}:${r.label}`;
      if (!m.has(k)) m.set(k, HUES[m.size % HUES.length]);
    }
    return (r: HallRow) => (r.kind === "empty" || !r.label ? null : m.get(`${r.kind}:${r.label}`) ?? HUES[0]);
  }, [rows]);
}

/* ------------------------------------------------------------ seat map */

export function SeatMap({ rows, color, compact, frontLabel }: { rows: HallRow[]; color: (r: HallRow) => string | null; compact?: boolean; frontLabel?: string }) {
  const { t } = useI18n();
  const max = Math.max(1, ...rows.map((r) => r.seats));
  return (
    <div className={cn("grid", compact ? "gap-1" : "gap-1.5")}>
      <div className={cn("mx-auto mb-1 grid place-items-center rounded-md bg-fg/85 font-semibold text-surface", compact ? "h-2.5 w-2/3 text-[0px]" : "h-7 w-3/4 text-[11.5px]")}>
        {!compact && (frontLabel ?? t("halls.front"))}
      </div>
      {rows.map((r, i) => {
        const c = color(r);
        return (
          <div key={i} className={cn("flex items-center", compact ? "gap-1.5" : "gap-2.5")} style={{ ["--i" as string]: i }}>
            {!compact && <span className="tabular w-6 shrink-0 text-center text-[11px] font-semibold text-muted">{i + 1}</span>}
            <div className={cn("flex flex-1 justify-center", compact ? "gap-[2px]" : "gap-1")}>
              {r.seats === 0 || r.kind === "empty" ? (
                <div className={cn("w-full rounded border border-dashed border-border-strong/70", compact ? "h-1.5" : "h-4")} />
              ) : (
                Array.from({ length: r.seats }).map((_, s) => (
                  <span key={s} className={cn("rounded-[3px]", compact ? "h-1.5" : "h-4")}
                    style={{ width: compact ? `${Math.min(10, 100 / max)}%` : `min(22px, ${92 / max}%)`, background: c ?? "var(--border-strong)", opacity: compact ? 0.85 : 1 }} />
                ))
              )}
            </div>
            {!compact && (
              <span className="w-36 shrink-0 truncate text-[12px]" style={{ color: c ?? "var(--muted)" }}>
                {r.kind === "empty" ? t("halls.kind.empty") : r.label || "—"}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------ page */

export default function HallsPage({ id }: { id?: string }) {
  if (id && /^\d+$/.test(id)) return <HallEditor id={Number(id)} />;
  return <HallsList />;
}

type LocFilter = number | "all" | "none";

function HallsList() {
  const { t, dir } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const menu = useContextMenu();
  const [loc, setLoc] = useState<LocFilter>(() => {
    const s = sessionStorage.getItem("unisched.hallsLoc");
    return s === null ? "all" : s === "all" || s === "none" ? s : Number(s);
  });
  useEffect(() => sessionStorage.setItem("unisched.hallsLoc", String(loc)), [loc]);
  const locs = useAsync(() => api.locations.list());
  const halls = useAsync(() => api.halls.list());
  useDataChanged(() => { locs.reload(); halls.reload(); });
  const [adding, setAdding] = useState(false);
  const [locDialog, setLocDialog] = useState<Partial<Location> | null>(null);
  const [applyFrom, setApplyFrom] = useState<Hall | null>(null);
  const [auto, setAuto] = useState<number[] | null | undefined>(undefined); // undefined: closed; null: all locations
  const rule = useAsync(() => api.halls.proctorRule());
  useDataChanged(() => rule.reload());
  const [ruleOpen, setRuleOpen] = useState(false);
  const [splitOf, setSplitOf] = useState<Hall | null>(null);
  const merge = useMerge();

  /** Put halls or a location in or out of the exam; offers undo when invigilators were freed. */
  const toggleHalls = async (hs: Hall[], on: boolean) => {
    try {
      const r = await api.halls.setActive(hs.map((h) => h.id), on);
      dataChanged();
      const name = hs.length === 1 ? hs[0].name : t("halls.nHalls", { n: hs.length });
      const msg = on ? t("halls.nowActive", { name }) : r.freed ? t("halls.nowInactiveFreed", { name, n: r.freed }) : t("halls.nowInactive", { name });
      toast.success(msg, { label: t("undo"), run: async () => {
        await api.halls.setActive(hs.map((h) => h.id), !on);
        if (r.previous.length) await api.dist.restore(r.previous);
        dataChanged();
      } });
    } catch (e) { toast.fail(e); }
  };
  const toggleLocation = async (l: Location, on: boolean) => {
    try {
      const r = await api.locations.setActive(l.id, on);
      dataChanged();
      const msg = on ? t("halls.nowActive", { name: l.name }) : r.freed ? t("halls.nowInactiveFreed", { name: l.name, n: r.freed }) : t("halls.nowInactive", { name: l.name });
      toast.success(msg, { label: t("undo"), run: async () => {
        await api.locations.setActive(l.id, !on);
        if (r.previous.length) await api.dist.restore(r.previous);
        dataChanged();
      } });
    } catch (e) { toast.fail(e); }
  };

  useEffect(() => {
    const on = () => setAdding(true);
    addEventListener("unisched:new", on);
    return () => removeEventListener("unisched:new", on);
  }, []);

  const all = halls.data ?? [];
  const shown = all.filter((h) => loc === "all" || (loc === "none" ? !h.location_id : h.location_id === loc));
  const color = useLabelColors(all.map((h) => h.rows));
  const noLocCount = all.filter((h) => !h.location_id).length;
  const Fwd = dir === "rtl" ? ArrowLeft : ArrowRight;

  const removeHalls = async (ids: number[]) => {
    if (!(await confirm({ title: t("confirmDelete"), body: all.filter((h) => ids.includes(h.id)).map((h) => h.name).join("، "), confirm: t("delete"), danger: true }))) return;
    try {
      const r = await api.halls.delete(ids);
      dataChanged();
      toast.success(t("deletedN", { n: r.deleted }), { label: t("undo"), run: async () => { await api.halls.restore(r.snapshot); dataChanged(); } });
    } catch (e) { toast.fail(e); }
  };

  const hallMenu = (e: React.MouseEvent, h: Hall): MenuEntry[] => {
    const items: MenuEntry[] = [
      { label: t("halls.editStructure"), icon: <Pencil />, run: () => navigate("halls", h.id) },
      { label: t("duplicate"), icon: <Copy />, run: async () => { await api.halls.duplicate(h.id); dataChanged(); } },
      { label: t("halls.applyTo"), icon: <CopyPlus />, run: () => setApplyFrom(h) },
      h.group_id ? { label: t("sector.merge"), icon: <Merge />, run: () => merge(h) }
        : { label: t("sector.split"), icon: <Scissors />, disabled: h.rows.length < 2, run: () => setSplitOf(h) },
      { label: h.active ? t("halls.deactivate") : t("halls.activate"), icon: <DoorOpen />, run: () => toggleHalls([h], !h.active) },
      "sep",
      ...(locs.data ?? []).filter((l) => l.id !== h.location_id).map<MenuEntry>((l) => ({
        label: `${t("halls.moveTo")}: ${l.name}`, icon: <FolderInput />, run: async () => { await api.locations.moveHalls([h.id], l.id); dataChanged(); toast.success(t("halls.moved")); },
      })),
      "sep",
      { label: t("delete"), icon: <Trash2 />, danger: true, run: () => removeHalls([h.id]) },
    ];
    menu(e, items);
    return items;
  };

  const locMenu = (e: React.MouseEvent, l: Location) => menu(e, [
    { label: t("rename"), icon: <Pencil />, run: () => setLocDialog(l) },
    { label: l.active ? t("halls.deactivate") : t("halls.activate"), icon: <DoorOpen />, run: () => toggleLocation(l, !l.active) },
    { label: t("halls.autoHere"), icon: <Shuffle />, run: () => setAuto([l.id]) },
    "sep",
    { label: t("halls.deleteLocation"), icon: <Trash2 />, danger: true, run: async () => {
      const r = await confirm({ title: `${t("halls.deleteLocation")}: ${l.name}`, body: t("halls.deleteLocationBody"), confirm: t("delete"), danger: true,
        extra: l.halls ? { label: t("halls.deleteLocationHalls", { n: l.halls }) } : undefined });
      if (!r) return;
      try { await api.locations.delete(l.id, r.extra); if (loc === l.id) setLoc("all"); dataChanged(); } catch (err) { toast.fail(err); }
    } },
  ]);

  const loading = !halls.data || !locs.data;
  const currentLoc = typeof loc === "number" ? locs.data?.find((l) => l.id === loc) : undefined;

  return (
    <Page>
      <PageHeader title={t("page.halls")} subtitle={t("halls.subtitle")} actions={<>
        <Button onClick={() => setRuleOpen(true)}><Users />{t("prule.button")}{rule.data?.enabled && <Badge tone="accent">{t("prule.on")}</Badge>}</Button>
        <Button onClick={() => setAuto(null)} disabled={!all.some((h) => h.live)}><Shuffle />{t("halls.autoAll")}</Button>
        <Button onClick={() => setLocDialog({})}><MapPin />{t("halls.addLocation")}</Button>
        <Button variant="primary" onClick={() => setAdding(true)}><Plus />{t("halls.addHalls")}</Button>
      </>} />

      <div className="grid gap-4 lg:grid-cols-[17rem_1fr]">
        {/* locations */}
        <Card className="h-fit overflow-hidden lg:sticky lg:top-6">
          <div className="grid gap-0.5 p-2">
            <LocItem active={loc === "all"} icon={<Building2 />} name={t("halls.allLocations")} count={all.length} onClick={() => setLoc("all")} />
            <div className="my-1 h-px bg-border" />
            {loading && <Skeleton className="m-2 h-8" />}
            {(locs.data ?? []).map((l) => (
              <LocItem key={l.id} active={loc === l.id} icon={<MapPin />} name={l.name} count={l.halls}
                muted={!l.active}
                onClick={() => setLoc(l.id)} onContext={(e) => locMenu(e, l)}
                onMore={(e) => locMenu(e, l)}
                toggle={<Switch size="sm" checked={l.active} onChange={(v) => toggleLocation(l, v)}
                  ariaLabel={l.active ? t("halls.deactivate") : t("halls.activate")} />} />
            ))}
            {noLocCount > 0 && <LocItem active={loc === "none"} icon={<DoorOpen />} name={t("halls.noLocation")} count={noLocCount} onClick={() => setLoc("none")} muted />}
            <button onClick={() => setLocDialog({})} className="u-press mt-1 flex h-9 items-center gap-2 rounded-md px-2.5 text-[13px] text-accent hover:bg-accent-soft">
              <Plus className="size-4" />{t("halls.addLocation")}
            </button>
          </div>
        </Card>

        {/* halls */}
        <div className="min-w-0">
          {currentLoc && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold">{currentLoc.name}</h2>
              {currentLoc.active ? <>
                <Badge>{t("halls.seats", { n: currentLoc.seats })}</Badge>
                <Badge tone="accent">{currentLoc.filled}/{currentLoc.needed} {t("halls.proctors")}</Badge>
              </> : <Badge>{t("halls.inactive")}</Badge>}
              <div className="ms-auto flex items-center gap-2">
                <Switch checked={currentLoc.active} onChange={(v) => toggleLocation(currentLoc, v)} label={t("halls.inExam")} className="items-center" />
                <Button size="sm" disabled={!currentLoc.active} onClick={() => setAuto([currentLoc.id])}><Shuffle />{t("halls.autoHere")}</Button>
              </div>
            </div>
          )}
          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-56" />)}</div>
          ) : !shown.length ? (
            <Card>
              <EmptyState icon={<Building2 />} title={t("halls.emptyTitle")} body={t("halls.emptyBody")} action={<>
                {!locs.data?.length && <Button onClick={() => setLocDialog({})}><MapPin />{t("halls.addLocation")}</Button>}
                <Button variant="primary" onClick={() => setAdding(true)}><Plus />{t("halls.addHalls")}</Button>
              </>} />
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
              {shown.map((h, i) => (
                <div key={h.id} role="button" tabIndex={0} style={{ ["--i" as string]: i }}
                  onClick={() => navigate("halls", h.id)} onKeyDown={(e) => e.key === "Enter" && navigate("halls", h.id)}
                  onContextMenu={(e) => hallMenu(e, h)}
                  className={cn("u-rise u-lift group flex flex-col rounded-lg border bg-surface text-start focus-visible:outline-2 focus-visible:outline-accent",
                    h.live ? "border-border" : "border-dashed border-border-strong/80 bg-surface-2/60")}>
                  <div className="flex items-start gap-2 px-4 pt-4">
                    <div className={cn("min-w-0 flex-1", !h.live && "opacity-60")}>
                      <div className="truncate text-[15px] font-semibold">{h.name}</div>
                      <div className="truncate text-[12px] text-muted">{h.group_id ? <><span className="inline-flex items-center gap-1 align-middle"><Scissors className="size-3" />{t("sector.of", { name: h.group_name })}</span>{" · "}</> : null}{h.location_name || t("halls.noLocation")} · {floorLabel(t, h.floor)}</div>
                    </div>
                    <span className="mt-0.5" title={!h.location_active ? t("halls.locationOff") : undefined} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                      <Switch size="sm" checked={h.active} onChange={(v) => toggleHalls([h], v)}
                        ariaLabel={h.active ? t("halls.deactivate") : t("halls.activate")} />
                    </span>
                    <button aria-label={t("more")} onClick={(e) => { e.stopPropagation(); hallMenu(e, h); }}
                      className="grid size-7 place-items-center rounded-md text-muted opacity-0 transition-opacity hover:bg-surface-2 group-hover:opacity-100 focus:opacity-100">
                      <MoreHorizontal className="size-4" />
                    </button>
                  </div>
                  <div className={cn("min-h-24 flex-1 px-4 py-4", !h.live && "opacity-40 grayscale")}>
                    {h.rows.length ? <SeatMap rows={h.rows} color={color} compact /> : (
                      <div className="grid h-full place-items-center rounded-md border border-dashed border-border-strong/70 py-6 text-[12px] text-muted">{t("halls.addRow")}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 border-t border-border px-4 py-2.5 text-[12px] text-muted">
                    <span>{t("halls.rowsN", { n: h.rows.length })}</span>·
                    <span>{t("halls.seats", { n: h.seats })}</span>
                    {h.live ? (
                      <span className={cn("ms-auto inline-flex items-center gap-1", h.proctors.length >= h.proctors_needed ? "text-success" : "text-warning")}>
                        <UserCheck className="size-3.5" /><span dir="ltr" className="tabular">{h.proctors.length}/{h.proctors_needed}</span>
                      </span>
                    ) : (
                      <span className="ms-auto">{!h.active ? t("halls.inactive") : !h.location_active ? t("halls.locationOff") : t("halls.notInSession")}</span>
                    )}
                    <Fwd className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                  </div>
                </div>
              ))}
              <button onClick={() => setAdding(true)} className="u-press grid min-h-56 place-items-center rounded-lg border-2 border-dashed border-border-strong/70 text-muted hover:border-accent hover:text-accent">
                <span className="grid justify-items-center gap-2 text-[13px]"><Plus className="size-6" />{t("halls.addHalls")}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <AddHallsDialog open={adding} onClose={() => setAdding(false)} locations={locs.data ?? []} defaultLoc={typeof loc === "number" ? loc : null} />
      <LocationDialog value={locDialog} onClose={() => setLocDialog(null)} onCreated={(l) => setLoc(l.id)} />
      <ApplyStructureDialog from={applyFrom} halls={all} onClose={() => setApplyFrom(null)} />
      <ProctorRuleDialog open={ruleOpen} halls={all} onClose={() => setRuleOpen(false)} />
      <SplitDialog hall={splitOf} rule={rule.data ?? null} onClose={() => setSplitOf(null)} />
      <AutoDialog open={auto !== undefined} initialLocations={auto ?? null} onClose={() => setAuto(undefined)}
        onDone={(r) => toast.success(t("dist.autoDone", { n: r.filled }), { label: t("halls.openDistribution"), run: () => navigate("distribution") })} />
    </Page>
  );
}

function LocItem({ active, icon, name, count, sub, onClick, onContext, onMore, muted, toggle }: {
  active: boolean; icon: React.ReactNode; name: string; count: number; sub?: string; onClick: () => void;
  onContext?: (e: React.MouseEvent) => void; onMore?: (e: React.MouseEvent) => void; muted?: boolean; toggle?: React.ReactNode;
}) {
  return (
    <div role="button" tabIndex={0} onClick={onClick} onContextMenu={onContext} onKeyDown={(e) => e.key === "Enter" && onClick()}
      className={cn("group flex h-10 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] transition-colors [&>svg]:size-4",
        active ? "bg-accent-soft font-semibold text-accent-strong dark:text-accent" : "hover:bg-surface-2", muted && !active && "text-muted")}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {sub && <span dir="ltr" className="tabular text-[11px] text-muted">{sub}</span>}
      <span className="tabular grid h-5 min-w-5 place-items-center rounded-full bg-surface-2 px-1.5 text-[11px] text-muted">{count}</span>
      {toggle && <span className="grid place-items-center" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>{toggle}</span>}
      {onMore && (
        <button aria-label="…" onClick={(e) => { e.stopPropagation(); onMore(e); }} className="-me-1 grid size-6 place-items-center rounded text-muted opacity-0 hover:bg-surface group-hover:opacity-100">
          <MoreHorizontal className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function LocationDialog({ value, onClose, onCreated }: { value: Partial<Location> | null; onClose: () => void; onCreated: (l: Location) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (value) { setName(value.name ?? ""); setErr(null); } }, [value]);
  const submit = async () => {
    setBusy(true);
    try {
      if (value?.id) await api.locations.update(value.id, { name });
      else onCreated(await api.locations.create(name));
      dataChanged();
      toast.success(t("saved"));
      onClose();
    } catch (e) { setErr(errorText(t, e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!value} onClose={onClose} title={value?.id ? t("halls.renameLocation") : t("halls.addLocation")}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} onClick={submit}>{t("save")}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label={t("halls.locationName")} hint={t("halls.locationHint")} error={err}>
          {(id) => <Input id={id} autoFocus value={name} aria-invalid={!!err} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </form>
    </Dialog>
  );
}

/* ------------------------------------------------------------ add many halls */

function stageName(t: (k: Key) => string, n: number) { return t(`stage.${n}` as Key); }

type Group = { kind: RowKind; label: string };

function AddHallsDialog({ open, onClose, locations, defaultLoc }: { open: boolean; onClose: () => void; locations: Location[]; defaultLoc: number | null }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const sugg = useAsync(() => api.halls.suggestions());
  const [count, setCount] = useState(3);
  const [prefix, setPrefix] = useState("");
  const [start, setStart] = useState(1);
  const [proctors, setProctors] = useState(2);
  const [loc, setLoc] = useState<number | 0>(0);
  const [floor, setFloor] = useState(0);
  const [rowsN, setRowsN] = useState(6);
  const [seats, setSeats] = useState(8);
  const [groups, setGroups] = useState<Group[]>([]);
  const [order, setOrder] = useState<HallRow[] | null>(null); // a shuffled order, until something changes
  const [sectors, setSectors] = useState(1);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setLoc(defaultLoc ?? 0); setPrefix(t("halls.prefix") === "Name" ? "Hall" : "قاعة");
    setGroups([{ kind: "stage", label: stageName(t, 1) }, { kind: "stage", label: stageName(t, 2) }]);
    setSectors(1); setOrder(null);
  }, [open, defaultLoc, t]);
  useEffect(() => setOrder(null), [rowsN, seats, groups]);
  const rows = order ?? cycleRows(rowsN, seats, groups.filter((g) => g.label.trim()));
  const color = useLabelColors([rows]);
  const bad = clashes(rows);

  const setGroup = (i: number, p: Partial<Group>) => setGroups(groups.map((g, j) => (j === i ? { ...g, ...p } : g)));
  const nextStage = () => {
    const used = new Set(groups.map((g) => g.label));
    const n = [1, 2, 3, 4, 5, 6].find((k) => !used.has(stageName(t, k)));
    setGroups([...groups, { kind: "stage", label: n ? stageName(t, n) : "" }]);
  };
  const stages = [1, 2, 3, 4, 5, 6].map((n) => ({ value: stageName(t, n), label: stageName(t, n) }));
  const sectorRows = sectors > 1 ? evenly(rows.length, sectors) : [];

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.halls.createMany({ count, prefix, start, proctors_needed: proctors, rows, location_id: loc || null, floor });
      if (sectors > 1 && rows.length >= sectors) {
        for (const id of r.ids) await api.halls.split(id, sectorRows.map((n, i) => ({ name: sectorName(i, lang, t("sector.word")), rows: n })));
      }
      toast.success(t("halls.created", { n: r.created }));
      dataChanged();
      onClose();
    } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} title={t("halls.addHalls")} wide
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" loading={busy} disabled={!rows.length && sectors > 1} onClick={submit}><Plus />{t("add")} ({count})</Button></>}>
      <div className="grid gap-6 md:grid-cols-[1fr_17rem]">
        <div className="grid content-start gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("halls.location")}>
              <Select<number> value={loc} onChange={setLoc} options={[{ value: 0, label: t("halls.noLocation") }, ...locations.map((l) => ({ value: l.id, label: l.name }))]} />
            </Field>
            <Field label={t("floor.label")}><FloorSelect value={floor} onChange={setFloor} /></Field>
            <Field label={t("halls.prefix")} hint={`${prefix} ${start}، ${prefix} ${start + 1}…`}>
              {(id) => <Input id={id} value={prefix} onChange={(e) => setPrefix(e.target.value)} />}
            </Field>
            <Field label={t("halls.startAt")}><NumberField value={start} onChange={setStart} min={1} max={9999} /></Field>
            <Field label={t("halls.count")}><NumberField value={count} onChange={setCount} min={1} max={200} /></Field>
            <Field label={t("halls.proctorsNeeded")}><NumberField value={proctors} onChange={setProctors} min={0} max={12} /></Field>
          </div>

          <div className="grid gap-4 rounded-lg border border-border p-4">
            <div className="text-[13px] font-semibold">{t("halls.structure")}</div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("halls.rowsToAdd")}><NumberField value={rowsN} onChange={setRowsN} min={0} max={40} /></Field>
              <Field label={t("halls.seatsEach")}><NumberField value={seats} onChange={setSeats} min={0} max={60} /></Field>
            </div>
            <Field label={t("halls.groups")} hint={t("halls.groupsHint")}>
              <div className="grid gap-2">
                {groups.map((g, i) => (
                  <div key={i} className="grid grid-cols-[1.25rem_auto_minmax(0,1fr)_auto] items-center gap-2">
                    <span className="size-3 rounded-sm" style={{ background: color({ ...g, seats: 1 }) ?? "var(--border)" }} />
                    <Segmented<RowKind> size="sm" value={g.kind} onChange={(kind) => setGroup(i, { kind, label: kind === "stage" ? stageName(t, 1) : "" })}
                      options={(["stage", "subject", "specialty"] as RowKind[]).map((k) => ({ value: k, label: t(`halls.kind.${k}` as Key) }))} />
                    {g.kind === "stage"
                      ? <Select<string> size="sm" value={g.label} onChange={(v) => setGroup(i, { label: v })} options={stages} other={(v) => setGroup(i, { label: v })} otherLabel={t("halls.otherStage")} />
                      : <LabelInput value={g.label} onChange={(v) => setGroup(i, { label: v })} suggestions={sugg.data?.[g.kind as "subject" | "specialty"] ?? []}
                          placeholder={g.kind === "subject" ? t("halls.kind.subject") : t("staff.specialtyHint")} />}
                    <Button size="iconSm" variant="ghost" aria-label={t("delete")} disabled={groups.length < 2} onClick={() => setGroups(groups.filter((_, j) => j !== i))}><X /></Button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="ghost" disabled={groups.length >= 8} onClick={nextStage}><Plus />{t("halls.addGroup")}</Button>
                  <Button size="sm" variant="ghost" disabled={rows.length < 2} onClick={() => setOrder(arrangeRows(rows, true))}><Shuffle />{t("halls.shuffleRows")}</Button>
                  {order && <Button size="sm" variant="ghost" onClick={() => setOrder(null)}>{t("halls.inTurn")}</Button>}
                </div>
              </div>
            </Field>
            {bad.size > 0 && <p className="text-[12px] text-warning">{t("halls.sameNeighbours")}</p>}
            <Field label={t("halls.sectors")} hint={sectors > 1 ? t("halls.sectorsHint", { n: sectors, rows: sectorRows.join("، ") }) : t("halls.noSectors")}>
              <Segmented<string> className="w-full [&>button]:flex-1 [&>button]:justify-center" value={String(sectors)} onChange={(v) => setSectors(Number(v))}
                options={["1", "2", "3", "4"].map((v) => ({ value: v, label: v === "1" ? t("halls.noSplit") : v }))} />
            </Field>
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface-2/60 p-4">
          <div className="mb-3 text-[12px] font-semibold text-muted">{prefix} {start}</div>
          <SeatMap rows={rows} color={color} />
          {sectors > 1 && (
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11.5px] text-muted">
              {sectorRows.map((n, i) => <span key={i} className="rounded border border-border px-1.5 py-0.5">{sectorName(i, lang, t("sector.word"))}: {n}</span>)}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function ApplyStructureDialog({ from, halls, onClose }: { from: Hall | null; halls: Hall[]; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [sel, setSel] = useState<Set<number>>(new Set());
  useEffect(() => setSel(new Set()), [from]);
  const others = halls.filter((h) => h.id !== from?.id);
  const submit = async () => {
    try {
      const r = await api.halls.applyStructure(from!.id, [...sel]);
      toast.success(t("halls.applied", { n: r.updated }));
      dataChanged();
      onClose();
    } catch (e) { toast.fail(e); }
  };
  return (
    <Dialog open={!!from} onClose={onClose} title={t("halls.applyToTitle")} description={t("halls.applyToBody")}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" disabled={!sel.size} onClick={submit}>{t("apply")} ({sel.size})</Button></>}>
      <div className="grid gap-1">
        <Checkbox className="mb-2" checked={sel.size === others.length && others.length > 0} indeterminate={sel.size > 0 && sel.size < others.length}
          onChange={(v) => setSel(v ? new Set(others.map((h) => h.id)) : new Set())} label={t("all")} />
        {others.map((h) => (
          <Checkbox key={h.id} className="rounded-md px-2 py-1.5 hover:bg-surface-2" checked={sel.has(h.id)}
            onChange={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(h.id); else n.delete(h.id); return n; })}
            label={<>{h.name} <span className="text-muted">· {h.location_name || t("halls.noLocation")}</span></>} />
        ))}
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------ hall editor */

function HallEditor({ id }: { id: number }) {
  const { t, dir } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const hall = useAsync(() => api.halls.get(id), [id]);
  const locs = useAsync(() => api.locations.list());
  const sugg = useAsync(() => api.halls.suggestions());
  const rule = useAsync(() => api.halls.proctorRule());
  const cohorts = useAsync(() => api.students.list());
  const [splitting, setSplitting] = useState(false);
  const merge = useMerge();
  const [f, setF] = useState<Hall | null>(null);
  const [busy, setBusy] = useState(false);
  const [quickN, setQuickN] = useState(2);
  useEffect(() => { if (hall.data) setF(structuredClone(hall.data)); }, [hall.data]);
  const color = useLabelColors(f ? [f.rows] : []);
  const dirty = !!f && !!hall.data && JSON.stringify(pick(f)) !== JSON.stringify(pick(hall.data));
  const Back = dir === "rtl" ? ArrowRight : ArrowLeft;

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });

  if (hall.error) return <Page><EmptyState icon={<DoorOpen />} title={errorText(t, hall.error)} action={<Button onClick={() => navigate("halls")}><Back />{t("back")}</Button>} /></Page>;
  if (!f) return <Page><Skeleton className="mb-4 h-8 w-64" /><Skeleton className="h-96" /></Page>;

  const setRows = (rows: HallRow[]) => setF({ ...f, rows });
  const setRow = (i: number, patch: Partial<HallRow>) => setRows(f.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= f.rows.length) return;
    const rows = [...f.rows];
    [rows[i], rows[j]] = [rows[j], rows[i]];
    setRows(rows);
  };
  const addRows = (n: number) => {
    const last = f.rows[f.rows.length - 1];
    const prev = f.rows[f.rows.length - 2];
    const extra = Array.from({ length: n }, (_, k) => {
      // continue an alternating pattern if there is one
      const src = prev && last && prev.label !== last.label ? (k % 2 ? last : prev) : last;
      return { kind: src?.kind ?? "stage", label: src?.label ?? stageName(t, 1), seats: src?.seats ?? 8 } as HallRow;
    });
    setRows([...f.rows, ...extra]);
  };

  async function save() {
    if (!f) return;
    setBusy(true);
    try {
      const { rows, ...rest } = pick(f);
      const h = await api.halls.update(f.id, planned ? rest : { ...rest, rows });
      hall.setData(h);
      dataChanged();
      toast.success(t("saved"));
    } catch (e) { toast.fail(e); } finally { setBusy(false); }
  }

  const stages = [1, 2, 3, 4, 5, 6].map((n) => ({ value: stageName(t, n), label: stageName(t, n) }));
  const labelOptions = (kind: RowKind, current: string) => {
    const base = kind === "stage" ? stages : (sugg.data?.[kind as "subject" | "specialty"] ?? []).map((s) => ({ value: s, label: s }));
    return current && !base.some((o) => o.value === current) ? [{ value: current, label: current }, ...base] : base;
  };

  const seatsNow = f.rows.reduce((s, r) => s + r.seats, 0);
  const planned = f.own_seating && f.rows.some((r) => r.seq);
  const clash = clashes(f.rows);
  const legend = [...new Map(f.rows.filter((r) => r.kind !== "empty" && r.label).map((r) => [`${r.kind}:${r.label}`, r])).values()];

  return (
    <Page>
      <div className="mb-4">
        <button onClick={() => navigate("halls")} className="u-press inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-muted hover:bg-surface-2 hover:text-fg">
          <Back className="size-4" />{t("page.halls")}
        </button>
      </div>
      <PageHeader title={f.name || "—"} subtitle={`${f.location_name || t("halls.noLocation")} · ${floorLabel(t, f.floor)}`} actions={<>
        {dirty && <Badge tone="warning" className="u-pop">{t("halls.unsaved")}</Badge>}
        {f.group_id ? <Button onClick={() => merge(f, () => navigate("halls", f.group_id ?? undefined))}><Merge />{t("sector.merge")}</Button>
          : <Button disabled={dirty || f.rows.length < 2} title={dirty ? t("halls.unsaved") : undefined} onClick={() => setSplitting(true)}><Scissors />{t("sector.split")}</Button>}
        <Button onClick={() => navigate("distribution", f.id)}><Users />{t("page.distribution")}</Button>
        <Button variant="danger" onClick={async () => {
          if (!(await confirm({ title: t("confirmDelete"), body: f.name, confirm: t("delete"), danger: true }))) return;
          const r = await api.halls.delete([f.id]);
          dataChanged();
          navigate("halls");
          toast.success(t("deletedN", { n: 1 }), { label: t("undo"), run: async () => { await api.halls.restore(r.snapshot); dataChanged(); } });
        }}><Trash2 /></Button>
        <Button variant="primary" loading={busy} disabled={!dirty} onClick={save}><Save />{t("save")}</Button>
      </>} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="grid content-start gap-4">
          <Card className="grid gap-4 p-5 sm:grid-cols-2 2xl:grid-cols-4">
            <Field label={t("halls.hallName")}>{(i) => <Input id={i} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
            <Field label={t("halls.location")}>
              <Select<number> value={f.location_id ?? 0} onChange={(v) => setF({ ...f, location_id: v || null, location_name: locs.data?.find((l) => l.id === v)?.name ?? null })}
                options={[{ value: 0, label: t("halls.noLocation") }, ...(locs.data ?? []).map((l) => ({ value: l.id, label: l.name }))]} />
            </Field>
            <Field label={t("floor.label")}><FloorSelect value={f.floor} onChange={(v) => setF({ ...f, floor: v })} /></Field>
            <Field label={t("halls.proctorsNeeded")}>
              <NumberField value={rule.data?.enabled && f.proctors_auto ? (neededFor(rule.data, seatsNow) ?? f.proctors_needed) : f.proctors_needed}
                onChange={(v) => setF({ ...f, proctors_needed: v, proctors_auto: false })} min={0} max={12} />
              <ProctorsAutoNote rule={rule.data ?? null} seats={seatsNow} auto={f.proctors_auto}
                onAuto={(v) => setF({ ...f, proctors_auto: v, proctors_needed: v ? (neededFor(rule.data, seatsNow) ?? f.proctors_needed) : f.proctors_needed })} />
            </Field>
            <Field label={t("halls.department")} hint={t("halls.departmentHint")} className="sm:col-span-2">
              <Select<string> value={f.department} onChange={(v) => setF({ ...f, department: v })}
                options={[{ value: "", label: t("halls.forAll") }, ...[...new Set([...(cohorts.data ?? []).map((c) => c.department).filter(Boolean), ...(f.department ? [f.department] : [])])].map((d) => ({ value: d, label: d }))]}
                other={(v) => setF({ ...f, department: v })} otherLabel={t("tt.otherDept")} />
            </Field>
            <Field label={t("halls.mixStages")} className="sm:col-span-2">
              <Segmented<"" | MixRule> size="sm" className="w-fit" value={f.mix_stages} onChange={(v) => setF({ ...f, mix_stages: v })}
                options={[{ value: "", label: t("mix.general") }, { value: "allow", label: t("mix.allow") }, { value: "forbid", label: t("mix.forbid") }, { value: "auto", label: t("mix.auto") }]} />
            </Field>
          </Card>

          {planned ? <OwnSeating hall={f} onReset={(h) => hall.setData(h)} /> : <Card>
            <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-[14.5px] font-semibold">{t("halls.structure")}</h3>
                <p className="text-[13px] text-muted">{t("halls.structureHint")}</p>
              </div>
              <Button title={t("halls.arrangeHint")} disabled={f.rows.length < 3} onClick={() => {
                const next = arrangeRows(f.rows);
                if (JSON.stringify(next) === JSON.stringify(f.rows)) toast.info(t("halls.arrangeNone"));
                else { setRows(next); toast.success(t("halls.arranged")); }
              }}><Rows3 />{t("halls.arrange")}</Button>
              <Button size="icon" variant="ghost" title={t("halls.shuffleRows")} aria-label={t("halls.shuffleRows")} disabled={f.rows.length < 3}
                onClick={() => setRows(arrangeRows(f.rows, true))}><Shuffle /></Button>
              <NumberField value={quickN} onChange={setQuickN} min={1} max={20} ariaLabel={t("halls.rowsToAdd")} />
              <Button onClick={() => addRows(quickN)}><Plus />{t("halls.addRows")}</Button>
            </div>
            {clash.size > 0 && (
              <div className="mx-4 mt-4 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-[12.5px] text-warning">
                <TriangleAlert className="size-4 shrink-0" />{t("halls.clashN", { n: clash.size })}
                <button className="ms-auto font-semibold hover:underline" onClick={() => setRows(arrangeRows(f.rows))}>{t("halls.arrange")}</button>
              </div>
            )}
            <div className="grid gap-2 p-4">
              {!f.rows.length && (
                <button onClick={() => addRows(1)} className="u-press grid place-items-center rounded-lg border-2 border-dashed border-border-strong/70 py-10 text-[13px] text-muted hover:border-accent hover:text-accent">
                  <span className="flex items-center gap-2"><Plus className="size-4" />{t("halls.addRow")}</span>
                </button>
              )}
              {f.rows.map((r, i) => {
                const c = color(r);
                return (
                  <div key={i} className={cn("u-rise grid grid-cols-[2.25rem_auto_minmax(9rem,1fr)_auto_auto] items-center gap-2 rounded-lg border bg-surface p-2 ps-0", clash.has(i) ? "border-warning/60 bg-warning-soft/40" : "border-border")}
                    style={{ borderInlineStart: `4px solid ${c ?? "var(--border)"}`, ["--i" as string]: Math.min(i, 10) }}>
                    <span className="tabular text-center text-[12px] font-bold text-muted">{i + 1}</span>
                    <Segmented<RowKind> size="sm" value={r.kind} onChange={(kind) => setRow(i, { kind, label: kind === "empty" ? "" : kind === r.kind ? r.label : kind === "stage" ? stageName(t, 1) : "", seats: kind === "empty" ? 0 : r.seats || 8 })}
                      options={(["stage", "subject", "specialty", "empty"] as RowKind[]).map((k) => ({ value: k, label: t(`halls.kind.${k}` as Key) }))} />
                    {r.kind === "empty" ? <span className="text-[12px] text-muted">—</span> : r.kind === "stage" ? (
                      <Select<string> size="sm" value={r.label} onChange={(v) => setRow(i, { label: v })} options={labelOptions("stage", r.label)} other={(v) => setRow(i, { label: v })} otherLabel={t("halls.otherStage")} />
                    ) : (
                      <LabelInput value={r.label} suggestions={labelOptions(r.kind, "").map((o) => o.value)} onChange={(v) => setRow(i, { label: v })}
                        placeholder={r.kind === "subject" ? t("halls.kind.subject") : t("staff.specialtyHint")} />
                    )}
                    <NumberField value={r.seats} onChange={(v) => setRow(i, { seats: v })} min={0} max={60} className="h-8" ariaLabel={t("halls.seatsPerRow")} />
                    <div className="flex">
                      <Button size="iconSm" variant="ghost" aria-label="↑" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                      <Button size="iconSm" variant="ghost" aria-label="↓" disabled={i === f.rows.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                      <Button size="iconSm" variant="ghost" title={t("duplicate")} onClick={() => setRows([...f.rows.slice(0, i + 1), { ...r }, ...f.rows.slice(i + 1)])}><Copy /></Button>
                      <Button size="iconSm" variant="ghost" title={t("delete")} className="hover:text-danger" onClick={() => setRows(f.rows.filter((_, j) => j !== i))}><X /></Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>}
        </div>

        <div className="grid content-start gap-4 xl:sticky xl:top-6 xl:h-fit">
          <Card className="p-5">
            <div className="mb-4 flex items-baseline justify-between">
              <span className="font-kufi text-lg font-bold">{f.name}</span>
              <span className="text-[12px] text-muted">{t("halls.rowsN", { n: f.rows.length })} · {t("halls.seats", { n: f.rows.reduce((s, r) => s + r.seats, 0) })}</span>
            </div>
            <div className="rounded-lg bg-surface-2/70 p-4">
              <SeatMap rows={f.rows} color={color} />
            </div>
            {legend.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {legend.map((r) => {
                  const n = f.rows.filter((x) => x.kind === r.kind && x.label === r.label).reduce((s, x) => s + x.seats, 0);
                  return (
                    <span key={`${r.kind}:${r.label}`} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-[12px]">
                      <span className="size-2.5 rounded-sm" style={{ background: color(r) ?? undefined }} />
                      {r.label}<span className="tabular text-muted">{n}</span>
                    </span>
                  );
                })}
              </div>
            )}
          </Card>
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13px] font-semibold">{t("halls.proctors")}</span>
              <span dir="ltr" className="tabular text-[12px] text-muted">{f.proctors.length}/{f.proctors_needed}</span>
            </div>
            <div className="grid gap-1.5">
              {Array.from({ length: f.proctors_needed }).map((_, i) => {
                const p = f.proctors.find((x) => x.slot === i + 1);
                return (
                  <div key={i} className={cn("flex h-9 items-center gap-2 rounded-md border px-3 text-[13px]", p ? "border-border" : "border-dashed border-border-strong/70 text-muted")}>
                    <span className="tabular w-5 text-[11px] text-muted">{i + 1}</span>{p?.name ?? t("dist.emptySlot")}
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      </div>
      <SplitDialog hall={splitting ? f : null} rule={rule.data ?? null} onClose={() => setSplitting(false)} />
    </Page>
  );
}

const pick = (h: Hall) => ({ name: h.name, location_id: h.location_id, floor: h.floor, proctors_needed: h.proctors_needed, proctors_auto: h.proctors_auto,
  mix_stages: h.mix_stages, department: h.department, rows: h.rows.map(({ kind, label, seats, stage }) => ({ kind, label, seats, stage: stage ?? "" })) });

/** A hall seated seat by seat for the open session (by the students' seating): its seats and a reset. */
function OwnSeating({ hall, onReset }: { hall: Hall; onReset: (h: Hall) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const groups: SeatGroup[] = [];
  const key = (g: SeatGroup) => `${g.specialty}\u0000${g.stage}`;
  for (const r of hall.rows) for (const g of r.seq ?? []) if (g && !groups.some((x) => key(x) === key(g))) groups.push(g);
  const grid = hall.rows.map((r) => (r.seq ?? Array(r.seats).fill(null)).map((g) => (g ? groups.findIndex((x) => key(x) === key(g)) : null)));
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-[14.5px] font-semibold">{t("halls.ownSeating")}</h3>
          <p className="text-[13px] text-muted">{t("halls.ownSeatingHint")}</p>
        </div>
        <Button onClick={async () => {
          try { onReset(await api.halls.resetSeating(hall.id)); dataChanged(); } catch (e) { toast.fail(e); }
        }}><Undo2 />{t("halls.resetSeating")}</Button>
      </div>
      <div className="grid gap-3 p-4">
        <PlanSeatMap grid={grid} />
        <div className="flex flex-wrap justify-center gap-1.5">
          {groups.map((g, i) => (
            <span key={i} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-0.5 text-xs">
              <span className="grid size-4 place-items-center rounded-sm text-[10px] font-bold text-[#1d2430]" style={{ background: SEAT_COLORS[i % SEAT_COLORS.length] }}>{i + 1}</span>
              {[g.specialty, g.stage].filter(Boolean).join(" — ")}
            </span>
          ))}
        </div>
      </div>
    </Card>
  );
}

export function FloorSelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const { t } = useI18n();
  const opts = FLOORS.includes(value) ? FLOORS : [...FLOORS, value].sort((a, b) => a - b);
  return (
    <Select<number> value={value} onChange={onChange} options={opts.map((n) => ({ value: n, label: floorLabel(t, n) }))}
      other={(txt) => { const n = parseInt(txt.replace(/[^\d-]/g, ""), 10); if (Number.isFinite(n) && n >= -3 && n <= 30) onChange(n); }}
      otherLabel={t("floor.other")} />
  );
}

/** Text input with our own suggestion list (no native datalist popup). */
function LabelInput({ value, onChange, suggestions, placeholder }: { value: string; onChange: (v: string) => void; suggestions: string[]; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const list = suggestions.filter((s) => s !== value && s.includes(value)).slice(0, 8);
  return (
    <div className="relative">
      <Input className="h-8" value={value} placeholder={placeholder} onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)} />
      {open && list.length > 0 && (
        <div className="u-menu absolute inset-x-0 top-9 z-30 rounded-lg border border-border bg-surface p-1 shadow-xl">
          {list.map((s) => (
            <button key={s} onMouseDown={(e) => { e.preventDefault(); onChange(s); setOpen(false); }} className="block w-full rounded-md px-2.5 py-1.5 text-start text-[13px] hover:bg-surface-2">{s}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Merge a split hall's sectors back into one hall, after asking. */
function useMerge() {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  return async (h: Hall, then?: () => void) => {
    if (!(await confirm({ title: `${t("sector.merge")}: ${h.group_name}`, body: t("sector.mergeBody", { name: h.group_name }), confirm: t("sector.merge") }))) return;
    try {
      const r = await api.halls.merge(h.id);
      dataChanged();
      toast.success(t("sector.merged", { name: r.hall.name }) + (r.freed ? ` ${t("prule.freed", { n: r.freed })}` : ""));
      then?.();
    } catch (e) { toast.fail(e); }
  };
}
