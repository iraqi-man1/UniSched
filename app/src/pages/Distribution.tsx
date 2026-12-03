import { useEffect, useMemo, useState } from "react";
import { Accessibility, Building2, Clock, Crown, DoorClosed, DoorOpen, Eraser, GripVertical, MapPin, Plus, Search, Shuffle, TriangleAlert, Undo2, UserPlus, UserX, X } from "lucide-react";
import { api } from "../lib/engine";
import { errorText, floorLabel, useI18n, type Key } from "../lib/i18n";
import { navigate } from "../lib/router";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn } from "../lib/utils";
import { ROLES, type Candidate, type Hall, type Location, type Proctor, type Role } from "../lib/types";
import { Card, Page, PageHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Badge } from "../components/ui/badge";
import { Checkbox, Segmented, Switch } from "../components/ui/controls";
import { Select } from "../components/ui/select";
import { Dialog, useConfirm } from "../components/ui/dialog";
import { useToast } from "../components/ui/toast";
import { useContextMenu } from "../components/ui/contextmenu";
import { Celebrate, CountUp, EmptyState, Skeleton } from "../components/ui/misc";
import { SeatMap, useLabelColors } from "./Halls";
import { SessionBar, SessionHallsDialog } from "../components/SessionBar";
import type { Session } from "../lib/types";

type Filter = "all" | "open" | "full";

export default function DistributionPage({ id }: { id?: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const menu = useContextMenu();
  const halls = useAsync(() => api.halls.list());
  const summary = useAsync(() => api.dist.summary());
  const [hallsOf, setHallsOf] = useState<Session | null>(null);
  const free = useAsync(() => api.dist.candidates());
  const staffAll = useAsync(() => api.staff.list({ status: "exempt" }));
  const locs = useAsync(() => api.locations.list());
  const absent = useAsync(() => api.dist.absences());
  useDataChanged(() => { halls.reload(); summary.reload(); free.reload(); staffAll.reload(); locs.reload(); absent.reload(); });
  const [subFor, setSubFor] = useState<{ hall: Hall; person: Proctor } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [loc, setLoc] = useState<number>(0);
  const [picking, setPicking] = useState<{ hall: Hall; slot: number } | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);
  const [celebrate, setCelebrate] = useState<{ filled: number; open: number } | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  // the name being dragged and the hall it comes from (0: the free list)
  const [dragging, setDragging] = useState<{ id: number; hall: number } | null>(null);
  const [overSlot, setOverSlot] = useState<string | null>(null);
  const [freeQuery, setFreeQuery] = useState("");
  const focusId = id ? Number(id) : null;

  useEffect(() => {
    if (focusId && halls.data) document.querySelector(`[data-hall="${focusId}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusId, halls.data]);

  const every = halls.data ?? [];
  const all = every.filter((h) => h.live); // halls switched off are not part of this exam
  const color = useLabelColors(all.map((h) => h.rows));
  const shown = all.filter((h) => (!loc || h.location_id === loc) &&
    (filter === "all" || (filter === "open" ? h.proctors.length < h.proctors_needed : h.proctors.length >= h.proctors_needed)));
  const groups = useMemo(() => {
    const m = new Map<string, Hall[]>();
    for (const h of shown) { const k = h.location_name ?? ""; m.set(k, [...(m.get(k) ?? []), h]); }
    return [...m.entries()];
  }, [shown]);
  // fewest duties in this exam first, so the fair choice is at the top
  const freePeople = (free.data ?? []).filter((c) => !c.hall_id && (!freeQuery || c.name.includes(freeQuery) || c.specialty.includes(freeQuery)))
    .sort((a, b) => Number(!!a.clash) - Number(!!b.clash) || a.same_day - b.same_day || a.duties - b.duties);
  const s = summary.data;

  const assign = async (hall: Hall, staffId: number, slot?: number, moveOk = false) => {
    try {
      const r = await api.dist.assign(hall.id, staffId, slot, moveOk);
      dataChanged();
      const name = free.data?.find((c) => c.id === staffId)?.name ?? "";
      toast.success(r.moved_from ? t("dist.moved", { name, from: r.moved_from }) : t("dist.assigned", { name, hall: hall.name }), {
        label: t("undo"), run: async () => { await api.dist.unassign(staffId); dataChanged(); },
      });
      return true;
    } catch (e) {
      const err = e as { code?: string; data?: { hall?: string } };
      if (err.code === "already_assigned") {
        const ok = await confirm({ title: errorText(t, e), confirm: t("dist.moveHere") });
        if (ok) return assign(hall, staffId, slot, true);
      } else toast.fail(e);
      return false;
    }
  };

  /** Drop a name on a hall: from the free list or from another hall. On a full hall the hall takes one more
   *  invigilator (2 becomes 3); on a taken place the two people swap. Undo puts everything back. */
  const dropPerson = async (hall: Hall, staffId: number, slot?: number) => {
    const previous = every.flatMap((h) => h.proctors.map((p) => ({ hall_id: h.id, staff_id: p.id, slot: p.slot })));
    const name = every.flatMap((h) => h.proctors).find((p) => p.id === staffId)?.name
      ?? free.data?.find((c) => c.id === staffId)?.name ?? "";
    try {
      const r = await api.dist.assign(hall.id, staffId, slot, true, slot === undefined);
      dataChanged();
      const msg = r.grew_from !== null ? t("dist.grew", { name, hall: hall.name, n: r.grew_from + 1 })
        : r.moved_from ? t("dist.moved", { name, from: r.moved_from }) : t("dist.assigned", { name, hall: hall.name });
      toast.success(msg, {
        label: t("undo"), run: async () => {
          await api.dist.restore(previous);
          if (r.grew_from !== null) await api.halls.update(hall.id, { proctors_needed: r.grew_from });
          dataChanged();
        },
      });
    } catch (e) { toast.fail(e); }
  };

  const dropOn = (e: React.DragEvent, hall: Hall, slot?: number) => {
    e.preventDefault(); e.stopPropagation();
    setDragOver(null); setOverSlot(null);
    const sid = Number(e.dataTransfer.getData("text/staff"));
    const from = Number(e.dataTransfer.getData("text/from-hall"));
    setDragging(null);
    if (!sid || from === hall.id) return;
    dropPerson(hall, sid, slot);
  };

  const setHead = async (hall: Hall, p: Proctor) => {
    try {
      const r = await api.dist.setHead(hall.id, p.head ? null : p.id);
      dataChanged();
      toast.success(p.head ? t("dist.headCleared", { hall: hall.name }) : t("dist.headSet", { name: p.name, hall: hall.name }), {
        label: t("undo"), run: async () => { await api.dist.setHead(hall.id, r.previous); dataChanged(); },
      });
    } catch (e) { toast.fail(e); }
  };

  const unassign = async (staffId: number, name: string) => {
    const r = await api.dist.unassign(staffId);
    dataChanged();
    toast.success(t("dist.removed", { name }), {
      label: t("undo"), run: async () => { if (r.previous) { await api.dist.assign(r.previous.hall_id, staffId, r.previous.slot); dataChanged(); } },
    });
  };

  const clear = async (hallIds?: number[]) => {
    const r = await api.dist.clear(hallIds);
    dataChanged();
    toast.success(t("dist.cleared"), { label: t("undo"), run: async () => { await api.dist.restore(r.previous); dataChanged(); } });
  };

  const loading = !halls.data || !s;

  return (
    <Page>
      <PageHeader title={t("page.distribution")} subtitle={t("dist.subtitle")} actions={<>
        <Button disabled={!s?.filled} onClick={async () => {
          if (await confirm({ title: t("dist.clear"), body: t("confirmDelete"), confirm: t("dist.clear"), danger: true })) clear();
        }}><Eraser />{t("dist.clear")}</Button>
        <Button variant="primary" disabled={!all.length} onClick={() => setAutoOpen(true)}><Shuffle />{t("dist.auto")}</Button>
      </>} />

      <SessionBar className="mb-4" />
      <SessionHallsDialog session={hallsOf} onClose={() => setHallsOf(null)} />

      {loading ? <Skeleton className="h-96" /> : !all.length ? (
        <Card><EmptyState icon={<Building2 />} title={every.length ? t("dist.noLiveHalls") : t("dist.noHalls")} body={every.length ? t("dist.noLiveHallsBody") : t("dist.noHallsBody")} action={<Button variant="primary" onClick={() => navigate("halls")}><Plus />{t("halls.addHalls")}</Button>} /></Card>
      ) : (
        <>
          {/* numbers */}
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {([["dist.needed", s.needed, ""], ["dist.filled", s.filled, "text-success"], ["dist.open", s.open, s.open ? "text-warning" : ""], ["dist.freeStaff", s.free, ""]] as const).map(([k, v, c], i) => (
              <Card key={k} className="u-rise px-4 py-3" style={{ ["--i" as string]: i }}>
                <div className="text-[12px] text-muted">{t(k as Key)}</div>
                <CountUp value={v} className={cn("text-[26px] font-bold leading-tight", c)} />
              </Card>
            ))}
          </div>
          {s.inactive_halls > 0 && (
            <div className="u-rise mb-4 flex items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-[13px] text-muted">
              <DoorClosed className="size-4" />{t("dist.inactiveNote", { n: s.inactive_halls })}
              <button className="ms-auto text-accent hover:underline" onClick={() => navigate("halls")}>{t("dist.manageHalls")}</button>
            </div>
          )}
          {s.outside_session > 0 && (
            <div className="u-rise mb-4 flex items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-[13px] text-muted">
              <DoorOpen className="size-4" />{t("dist.sessionHalls", { n: s.halls_on - s.outside_session, of: s.halls_on })}
              <button className="ms-auto text-accent hover:underline" onClick={async () => setHallsOf((await api.sessions.state()).session)}>{t("dist.pickHalls")}</button>
            </div>
          )}
          {s.shortfall > 0 && (
            <div className="u-rise mb-4 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13px] text-warning">
              <TriangleAlert className="size-4" />{t("dist.shortfall", { n: s.shortfall })}
            </div>
          )}

          <div className="grid gap-4 xl:grid-cols-[1fr_19rem]">
            <div className="min-w-0">
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <Select<number> className="w-56" value={loc} onChange={setLoc} options={[{ value: 0, label: t("halls.allLocations") }, ...(locs.data ?? []).filter((l) => l.active).map((l) => ({ value: l.id, label: l.name }))]} />
                <Segmented<Filter> value={filter} onChange={setFilter} options={[
                  { value: "all", label: t("dist.filterAll") }, { value: "open", label: t("dist.filterOpen") }, { value: "full", label: t("dist.filterFull") },
                ]} />
              </div>
              {groups.map(([name, hs]) => (
                <section key={name} className="mb-6">
                  {name && <h2 className="mb-2.5 flex items-center gap-2 text-[14px] font-semibold"><MapPin className="size-4 text-accent" />{name}</h2>}
                  <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
                    {hs.map((h, i) => {
                      const full = h.proctors.length >= h.proctors_needed;
                      return (
                        <Card key={h.id} data-hall={h.id} style={{ ["--i" as string]: Math.min(i, 10) }}
                          onDragOver={(e) => { if (dragging && dragging.hall !== h.id && (!full || h.proctors_needed < 12)) { e.preventDefault(); setDragOver(h.id); } }}
                          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver((d) => (d === h.id ? null : d)); }}
                          onDrop={(e) => dropOn(e, h)}
                          onContextMenu={(e) => menu(e, [
                            { label: t("halls.editStructure"), icon: <Building2 />, run: () => navigate("halls", h.id) },
                            { label: t("dist.clearHall"), icon: <Eraser />, disabled: !h.proctors.length, run: () => clear([h.id]) },
                          ])}
                          className={cn("u-rise overflow-hidden transition-[box-shadow,border-color]", dragOver === h.id && "border-accent ring-2 ring-accent/40", focusId === h.id && "ring-2 ring-accent")}>
                          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
                            <div className="w-16 shrink-0">{h.rows.length ? <SeatMap rows={h.rows} color={color} compact /> : <div className="h-6 rounded border border-dashed border-border-strong" />}</div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold">{h.name}</div>
                              <div className="truncate text-[11.5px] text-muted">{floorLabel(t, h.floor)} · {t("halls.seats", { n: h.seats })}</div>
                            </div>
                            <Badge tone={full ? "success" : "warning"}><span dir="ltr" className="tabular">{h.proctors.length}/{h.proctors_needed}</span></Badge>
                          </div>
                          <div className="grid gap-1.5 p-3">
                            {Array.from({ length: h.proctors_needed }).map((_, k) => {
                              const p = h.proctors.find((x) => x.slot === k + 1);
                              return p ? (
                                <div key={k} draggable title={t("dist.dragHint")}
                                  onDragStart={(e) => { e.dataTransfer.setData("text/staff", String(p.id)); e.dataTransfer.setData("text/from-hall", String(h.id)); e.dataTransfer.effectAllowed = "move"; setDragging({ id: p.id, hall: h.id }); }}
                                  onDragEnd={() => { setDragging(null); setDragOver(null); setOverSlot(null); }}
                                  onDragOver={(e) => { if (dragging && dragging.hall && dragging.hall !== h.id) { e.preventDefault(); e.stopPropagation(); setOverSlot(`${h.id}:${k}`); setDragOver(h.id); } }}
                                  onDragLeave={() => setOverSlot((o) => (o === `${h.id}:${k}` ? null : o))}
                                  onDrop={(e) => dropOn(e, h, k + 1)}
                                  onContextMenu={(e) => { e.stopPropagation(); menu(e, [
                                    { label: p.head ? t("dist.unmakeHead") : t("dist.makeHead"), icon: <Crown />, run: () => setHead(h, p) },
                                    { label: t("dist.absent"), icon: <UserX />, run: () => setSubFor({ hall: h, person: p }) },
                                    "sep",
                                    { label: t("dist.unassign"), icon: <X />, danger: true, run: () => unassign(p.id, p.name) },
                                  ]); }}
                                  className={cn("group flex h-9 cursor-grab items-center gap-2 rounded-md bg-surface-2 px-2.5 text-[13px] transition-[opacity,box-shadow] active:cursor-grabbing",
                                    dragging?.id === p.id && "opacity-40", overSlot === `${h.id}:${k}` && "ring-2 ring-accent")}>
                                  <GripVertical className="-ms-1 size-3.5 shrink-0 text-muted/60" />
                                  <span className="tabular w-4 text-[11px] text-muted">{k + 1}</span>
                                  <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                                  {p.head && <Badge tone="accent" title={t("dist.head")}><Crown />{t("dist.headShort")}</Badge>}
                                  {p.ground_only && <Accessibility className="size-3.5 text-warning" aria-label={t("staff.groundOnly")} />}
                                  <span className="text-[11px] text-muted group-hover:hidden">{t(`roleShort.${p.role}` as Key)}</span>
                                  <span className="hidden items-center group-hover:flex">
                                    <button title={p.head ? t("dist.unmakeHead") : t("dist.makeHead")} onClick={() => setHead(h, p)}
                                      className={cn("grid size-6 place-items-center rounded hover:bg-surface", p.head ? "text-accent-strong dark:text-accent" : "text-muted hover:text-fg")}>
                                      <Crown className="size-3.5" />
                                    </button>
                                    <button title={t("dist.absent")} onClick={() => setSubFor({ hall: h, person: p })} className="grid size-6 place-items-center rounded text-muted hover:bg-surface hover:text-warning">
                                      <UserX className="size-3.5" />
                                    </button>
                                    <button title={t("dist.unassign")} onClick={() => unassign(p.id, p.name)} className="grid size-6 place-items-center rounded text-muted hover:bg-surface hover:text-danger">
                                      <X className="size-3.5" />
                                    </button>
                                  </span>
                                </div>
                              ) : (
                                <button key={k} onClick={() => setPicking({ hall: h, slot: k + 1 })}
                                  onDragOver={(e) => { if (dragging && dragging.hall !== h.id) { e.preventDefault(); e.stopPropagation(); setOverSlot(`${h.id}:${k}`); setDragOver(h.id); } }}
                                  onDragLeave={() => setOverSlot((o) => (o === `${h.id}:${k}` ? null : o))}
                                  onDrop={(e) => dropOn(e, h, k + 1)}
                                  className={cn("u-press flex h-9 items-center gap-2 rounded-md border border-dashed border-border-strong/80 px-2.5 text-[13px] text-muted hover:border-accent hover:bg-accent-soft hover:text-accent",
                                    overSlot === `${h.id}:${k}` && "border-accent bg-accent-soft text-accent")}>
                                  <span className="tabular w-4 text-[11px]">{k + 1}</span><UserPlus className="size-4" />{t("dist.pick")}
                                </button>
                              );
                            })}
                            {full && dragOver === h.id && !overSlot && (
                              <div className="flex h-9 items-center gap-2 rounded-md border border-dashed border-accent bg-accent-soft px-2.5 text-[13px] text-accent-strong dark:text-accent">
                                <span className="tabular w-4 text-[11px]">{h.proctors_needed + 1}</span><Plus className="size-4" />{t("dist.extraPlace")}
                              </div>
                            )}
                            {h.proctors_needed === 0 && !(dragOver === h.id) && <span className="py-1.5 text-center text-[12px] text-muted">—</span>}
                          </div>
                        </Card>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>

            {/* free people */}
            <Card className="h-fit overflow-hidden xl:sticky xl:top-6">
              <div className="border-b border-border px-4 py-3">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-semibold">{t("dist.freeList")}</span>
                  <Badge tone="accent">{freePeople.length}</Badge>
                </div>
                <p className="mt-0.5 text-[12px] text-muted">{t("dist.freeListHint")}</p>
                <div className="relative mt-2.5">
                  <Search className="pointer-events-none absolute top-1/2 size-3.5 -translate-y-1/2 text-muted" style={{ insetInlineStart: 9 }} />
                  <Input value={freeQuery} onChange={(e) => setFreeQuery(e.target.value)} placeholder={t("search")} className="h-8 ps-8 text-[13px]" />
                </div>
              </div>
              <div className="max-h-[60vh] overflow-auto p-2">
                {!freePeople.length && <p className="p-3 text-center text-[12.5px] text-muted">{t("dist.noneFree")}</p>}
                {freePeople.map((c) => (
                  <div key={c.id} draggable={!c.clash} title={c.clash ? t("dist.clash", { time: c.clash }) : undefined} onDragStart={(e) => { e.dataTransfer.setData("text/staff", String(c.id)); e.dataTransfer.effectAllowed = "move"; setDragging({ id: c.id, hall: 0 }); }}
                    onDragEnd={() => { setDragging(null); setDragOver(null); setOverSlot(null); }}
                    className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px]", c.clash ? "opacity-50" : "cursor-grab hover:bg-surface-2 active:cursor-grabbing")}>
                    <GripVertical className="size-3.5 shrink-0 text-muted/60" />
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    {c.ground_only && <span title={t("staff.groundOnly")}><Accessibility className="size-3.5 text-warning" /></span>}
                    {c.clash ? <span title={t("dist.clash", { time: c.clash })}><Clock className="size-3.5 text-muted" /></span>
                      : c.same_day > 0 && <span title={t("dist.sameDayN", { n: c.same_day })} className="size-1.5 shrink-0 rounded-full bg-warning" />}
                    <span className="shrink-0 text-[11px] text-muted">{t(`roleShort.${c.role}` as Key)}</span>
                    <span title={t("dist.dutiesHint")} className={cn("tabular grid h-5 min-w-5 shrink-0 place-items-center rounded px-1 text-[11px]", c.duties ? "bg-surface-2 text-fg" : "bg-accent-soft text-accent-strong dark:text-accent")}>{c.duties}</span>
                  </div>
                ))}
              </div>
              {!!staffAll.data?.length && (
                <div className="border-t border-border px-4 py-2.5 text-[12px] text-muted">{t("dist.exemptHidden", { n: staffAll.data.length })}</div>
              )}
              {!!absent.data?.length && (
                <div className="border-t border-border">
                  <div className="flex items-center gap-2 px-4 pt-3 pb-1.5 text-[13px] font-semibold"><UserX className="size-4 text-warning" />{t("dist.absences")}<Badge tone="warning">{absent.data.length}</Badge></div>
                  <div className="grid gap-1 px-2 pb-2">
                    {absent.data.map((a) => (
                      <div key={a.id} className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] hover:bg-surface-2">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate"><span className="text-muted line-through">{a.name}</span>{a.substitute_name && <> ← <span className="font-medium">{a.substitute_name}</span></>}</span>
                          <span className="block truncate text-[11px] text-muted">{a.hall_name}{a.note && ` · ${a.note}`}</span>
                        </span>
                        <button title={t("dist.undoAbsent")} onClick={async () => { try { await api.dist.unsubstitute(a.id); dataChanged(); } catch (e) { toast.fail(e); } }}
                          className="grid size-6 place-items-center rounded text-muted opacity-0 hover:bg-surface hover:text-fg group-hover:opacity-100"><Undo2 className="size-3.5" /></button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          </div>
        </>
      )}

      <PickDialog target={picking} onClose={() => setPicking(null)} onPick={async (c) => {
        if (!picking) return;
        const ok = await assign(picking.hall, c.id, picking.slot, !!c.hall_id);
        if (ok) setPicking(null);
      }} />
      <AutoDialog open={autoOpen} onClose={() => setAutoOpen(false)} onDone={(r) => {
        setAutoOpen(false);
        dataChanged();
        if (r.filled) setCelebrate({ filled: r.filled, open: r.summary.open });
        toast[r.summary.open ? "info" : "success"](r.summary.open ? t("dist.shortfall", { n: r.summary.open }) : t("dist.filledN", { n: r.filled }), {
          label: t("undo"), run: async () => { await api.dist.restore(r.previous); dataChanged(); },
        });
      }} />
      <SubstituteDialog target={subFor} onClose={() => setSubFor(null)} />
      <Celebrate open={!!celebrate} onClose={() => setCelebrate(null)} title={t("dist.successTitle")}
        stats={[{ label: t("dist.filled"), value: celebrate?.filled ?? 0 }, { label: t("dist.open"), value: celebrate?.open ?? 0 }]} />
    </Page>
  );
}

function PickDialog({ target, onClose, onPick }: { target: { hall: Hall; slot: number } | null; onClose: () => void; onPick: (c: Candidate) => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [list, setList] = useState<Candidate[] | null>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (!target) return;
    setList(null); setQ(""); setActive(0);
    api.dist.candidates(target.hall.id).then(setList);
  }, [target]);
  const shown = (list ?? []).filter((c) => !q || c.name.includes(q) || c.specialty.includes(q))
    .sort((a, b) => Number(a.floor_blocked || a.specialty_blocked || !!a.clash) - Number(b.floor_blocked || b.specialty_blocked || !!b.clash));
  return (
    <Dialog open={!!target} onClose={onClose} title={`${t("dist.pick")} — ${target?.hall.name ?? ""}`} description={t("dist.slot", { n: target?.slot ?? 1 })}>
      <div className="grid gap-3">
        <Input autoFocus value={q} placeholder={t("search")} onChange={(e) => { setQ(e.target.value); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(shown.length - 1, a + 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
            if (e.key === "Enter" && shown[active] && !shown[active].floor_blocked && !shown[active].specialty_blocked && !shown[active].clash) onPick(shown[active]);
          }} />
        <div className="max-h-[50vh] overflow-auto rounded-md border border-border">
          {!list && <div className="grid gap-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>}
          {list && !shown.length && <p className="p-4 text-center text-[13px] text-muted">{t("dist.noCandidates")}</p>}
          {shown.map((c, i) => (
            <button key={c.id} onMouseEnter={() => setActive(i)} onClick={() => onPick(c)} disabled={c.floor_blocked || c.specialty_blocked || !!c.clash}
              className={cn("flex w-full items-center gap-2 border-b border-border px-3 py-2 text-start text-[13px] last:border-0 disabled:opacity-50", i === active && "bg-surface-2")}>
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate font-medium", c.hall_id && "text-muted")}>{c.name}</span>
                <span className="block truncate text-[11.5px] text-muted">{t(`role.${c.role}` as Key)}{c.specialty && ` · ${c.specialty}`}</span>
              </span>
              {c.ground_only && <Badge tone={c.floor_blocked ? "danger" : "warning"}><Accessibility />{t("dist.groundOnly")}</Badge>}
              {c.own_specialty && <Badge tone={c.specialty_blocked ? "danger" : "warning"}>{t("dist.ownSpecialty")}</Badge>}
              {c.clash ? <Badge tone="danger"><Clock />{t("dist.clash", { time: c.clash })}</Badge>
                : c.same_day > 0 && <Badge tone="warning">{t("dist.sameDayN", { n: c.same_day })}</Badge>}
              <span title={t("dist.dutiesHint")} className="tabular text-[11.5px] text-muted">{t("dist.dutiesN", { n: c.duties })}</span>
              {c.hall_id ? <Badge>{t("dist.alreadyIn", { hall: c.hall_name })}</Badge> : <Badge tone="success">{t("dist.free")}</Badge>}
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

/** Auto-distribution over all locations in the exam, or the ones ticked. Also holds the own-department rule. */
export function AutoDialog({ open, onClose, onDone, initialLocations = null }: {
  open: boolean; onClose: () => void; onDone: (r: Awaited<ReturnType<typeof api.dist.auto>>) => void;
  /** null: every location */
  initialLocations?: number[] | null;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [roles, setRoles] = useState<Set<Role>>(new Set(["teacher", "employee"]));
  const [keep, setKeep] = useState(true);
  const [shuffle, setShuffle] = useState(true);
  const [avoid, setAvoid] = useState(true);
  const [fair, setFair] = useState(true);
  const [busy, setBusy] = useState(false);
  const [locs, setLocs] = useState<Location[] | null>(null);
  const [loose, setLoose] = useState(0); // halls in the exam without a location
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [strict, setStrict] = useState<boolean | null>(null);

  useEffect(() => {
    if (!open) return;
    Promise.all([api.locations.list(), api.halls.list(), api.dist.rules()]).then(([ls, hs, r]) => {
      const on = ls.filter((l) => l.active && l.active_halls);
      setLocs(on);
      const n = hs.filter((h) => h.live && !h.location_id).length;
      setLoose(n);
      const all = [...on.map((l) => l.id), ...(n ? [0] : [])];
      setPicked(new Set(initialLocations ? all.filter((id) => initialLocations.includes(id)) : all));
      setStrict(r.strict_specialty);
    }).catch((e) => toast.fail(e));
  }, [open, initialLocations, toast]);

  const options = [...(locs ?? []).map((l) => ({ id: l.id, name: l.name, n: l.active_halls })),
    ...(loose ? [{ id: 0, name: t("halls.noLocation"), n: loose }] : [])];
  const everything = options.length > 0 && options.every((o) => picked.has(o.id));

  const setRule = async (v: boolean) => {
    setStrict(v);
    try {
      const r = await api.dist.setRules({ strict_specialty: v });
      if (r.removed) {
        dataChanged();
        toast.success(t("dist.ruleRemoved", { n: r.removed }), { label: t("undo"), run: async () => {
          await api.dist.setRules({ strict_specialty: false }); await api.dist.restore(r.previous); dataChanged(); setStrict(false);
        } });
      }
    } catch (e) { setStrict(!v); toast.fail(e); }
  };

  const run = async () => {
    setBusy(true);
    try {
      onDone(await api.dist.auto({ roles: [...roles], keep_existing: keep, shuffle, avoid_own_specialty: avoid, fair,
        location_ids: everything ? null : [...picked] }));
      dataChanged();
      onClose();
    }
    catch (e) { toast.fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title={everything ? t("dist.autoAllTitle") : t("dist.autoTitle")} description={t("dist.autoBody")}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button>
        <Button variant="primary" loading={busy} disabled={!roles.size || !picked.size} onClick={run}><Shuffle />{everything ? t("dist.runAll") : t("dist.run")}</Button></>}>
      <div className="grid gap-5">
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium">{t("dist.locations")}</span>
            {options.length > 1 && (
              <button type="button" className="text-[12.5px] text-accent hover:underline"
                onClick={() => setPicked(everything ? new Set() : new Set(options.map((o) => o.id)))}>
                {everything ? t("dist.selectNone") : t("dist.selectAll")}
              </button>
            )}
          </div>
          {!locs ? <Skeleton className="h-10" /> : !options.length ? (
            <p className="rounded-md border border-dashed border-border-strong/70 px-3 py-2.5 text-[12.5px] text-muted">{t("dist.noLiveHalls")}</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {options.map((o) => (
                <Checkbox key={o.id} className="rounded-md border border-border px-3 py-2" checked={picked.has(o.id)}
                  label={<span className="flex items-center gap-2"><span className="truncate">{o.name}</span><span className="text-[11.5px] font-normal text-muted">{t("halls.nHalls", { n: o.n })}</span></span>}
                  onChange={(v) => setPicked((s) => { const n = new Set(s); if (v) n.add(o.id); else n.delete(o.id); return n; })} />
              ))}
            </div>
          )}
        </div>
        <div>
          <div className="mb-2 text-[13px] font-medium">{t("dist.roles")}</div>
          <div className="grid grid-cols-2 gap-2">
            {ROLES.map((r) => (
              <Checkbox key={r} className="rounded-md border border-border px-3 py-2" checked={roles.has(r)} label={t(`role.${r}` as Key)}
                onChange={(v) => setRoles((s) => { const n = new Set(s); if (v) n.add(r); else n.delete(r); return n; })} />
            ))}
          </div>
        </div>
        <div className="grid gap-4 rounded-lg border border-border p-3.5">
          <Switch checked={!!strict} disabled={strict === null} onChange={setRule} label={t("dist.ruleOwn")} hint={t("dist.ruleOwnHint")} />
          {strict === false && <Switch checked={avoid} onChange={setAvoid} label={t("dist.avoidOwn")} hint={t("dist.avoidOwnHint")} />}
        </div>
        <Switch checked={fair} onChange={setFair} label={t("dist.fair")} hint={t("dist.fairHint")} />
        <Switch checked={keep} onChange={setKeep} label={t("dist.keepExisting")} />
        <Switch checked={shuffle} onChange={setShuffle} label={t("dist.shuffle")} />
      </div>
    </Dialog>
  );
}

/** Absent on the day: pick who takes their place (fewest duties first), or leave it open. */
function SubstituteDialog({ target, onClose }: { target: { hall: Hall; person: Proctor } | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [list, setList] = useState<Candidate[] | null>(null);
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  const [pick, setPick] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!target) return;
    setList(null); setQ(""); setNote(""); setPick(null);
    api.dist.candidates(target.hall.id).then(setList).catch((e) => toast.fail(e));
  }, [target, toast]);
  const shown = (list ?? []).filter((c) => !c.hall_id && !c.floor_blocked && !c.specialty_blocked && !c.clash && (!q || c.name.includes(q) || c.specialty.includes(q)))
    .sort((a, b) => a.same_day - b.same_day || a.duties - b.duties);
  const save = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const r = await api.dist.substitute(target.person.id, pick, note);
      dataChanged();
      const sub = shown.find((c) => c.id === pick)?.name;
      toast.success(sub ? t("dist.substituted", { sub, name: target.person.name, hall: target.hall.name }) : t("dist.markedAbsent", { name: target.person.name }), {
        label: t("undo"), run: async () => { await api.dist.unsubstitute(r.absence_id); dataChanged(); },
      });
      onClose();
    } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!target} onClose={onClose} title={t("dist.absentTitle", { name: target?.person.name ?? "" })} description={t("dist.absentBody", { hall: target?.hall.name ?? "" })}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button>
        <Button variant="primary" loading={busy} onClick={save}><UserX />{pick ? t("dist.confirmSub") : t("dist.confirmAbsent")}</Button></>}>
      <div className="grid gap-3">
        <Input autoFocus value={q} placeholder={t("search")} onChange={(e) => setQ(e.target.value)} />
        <div className="max-h-[42vh] overflow-auto rounded-md border border-border">
          <button onClick={() => setPick(null)} className={cn("flex w-full items-center gap-2 border-b border-border px-3 py-2.5 text-start text-[13px]", pick === null && "bg-accent-soft")}>
            <span className={cn("grid size-4 place-items-center rounded-full border", pick === null ? "border-brand bg-brand" : "border-border-strong")}>{pick === null && <span className="size-1.5 rounded-full bg-brand-fg" />}</span>
            <span className="flex-1 text-muted">{t("dist.noSubstitute")}</span>
          </button>
          {!list && <div className="grid gap-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>}
          {list && !shown.length && <p className="p-4 text-center text-[13px] text-muted">{t("dist.noCandidates")}</p>}
          {shown.map((c) => (
            <button key={c.id} onClick={() => setPick(c.id)}
              className={cn("flex w-full items-center gap-2 border-b border-border px-3 py-2 text-start text-[13px] last:border-0 hover:bg-surface-2", pick === c.id && "bg-accent-soft hover:bg-accent-soft")}>
              <span className={cn("grid size-4 shrink-0 place-items-center rounded-full border", pick === c.id ? "border-brand bg-brand" : "border-border-strong")}>{pick === c.id && <span className="size-1.5 rounded-full bg-brand-fg" />}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{c.name}</span>
                <span className="block truncate text-[11.5px] text-muted">{t(`role.${c.role}` as Key)}{c.specialty && ` · ${c.specialty}`}</span>
              </span>
              {c.same_day > 0 && <Badge tone="warning">{t("dist.sameDayN", { n: c.same_day })}</Badge>}
              <span className="tabular text-[11.5px] text-muted">{t("dist.dutiesN", { n: c.duties })}</span>
            </button>
          ))}
        </div>
        <Input value={note} placeholder={t("dist.absentNote")} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Dialog>
  );
}
