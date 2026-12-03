import { useEffect, useMemo, useRef, useState } from "react";
import { Accessibility, ClipboardPaste, Pencil, Plus, Search, ShieldCheck, ShieldOff, Trash2, UserPlus, Users } from "lucide-react";
import { api } from "../lib/engine";
import { errorText, useI18n, type Key } from "../lib/i18n";
import { dataChanged, useAsync, useDataChanged } from "../lib/useAsync";
import { cn } from "../lib/utils";
import { ROLES, type Role, type Staff } from "../lib/types";
import { Card, Page, PageHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Field, Input, Textarea } from "../components/ui/input";
import { Badge } from "../components/ui/badge";
import { Checkbox, Segmented, Switch } from "../components/ui/controls";
import { Select } from "../components/ui/select";
import { Dialog, useConfirm } from "../components/ui/dialog";
import { useToast } from "../components/ui/toast";
import { useContextMenu } from "../components/ui/contextmenu";
import { BarAction, EmptyState, SelectionBar, Skeleton } from "../components/ui/misc";

type Status = "" | "available" | "exempt" | "assigned" | "free";

export default function StaffPage({ id }: { id?: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const menu = useContextMenu();
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<Role | "">("");
  const [status, setStatus] = useState<Status>("");
  const { data, reload, setData } = useAsync(() => api.staff.list({ query, role, status }), [query, role, status]);
  useDataChanged(reload);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<Partial<Staff> | null>(null);
  const [importing, setImporting] = useState(false);
  const focusId = id ? Number(id) : null;

  useEffect(() => {
    const on = () => setEditing({});
    addEventListener("unisched:new", on);
    return () => removeEventListener("unisched:new", on);
  }, []);
  useEffect(() => {
    if (focusId && data) document.querySelector(`[data-row="${focusId}"]`)?.scrollIntoView({ block: "center" });
  }, [focusId, data]);

  const rows = data ?? [];
  const allSel = rows.length > 0 && rows.every((r) => sel.has(r.id));

  const setExempt = async (ids: number[], exempt: boolean) => {
    // optimistic for the inline switch
    setData((d) => d?.map((r) => (ids.includes(r.id) ? { ...r, exempt, hall_id: exempt ? null : r.hall_id, hall_name: exempt ? null : r.hall_name } : r)));
    try {
      const r = await api.staff.setExempt(ids, exempt);
      dataChanged();
      if (exempt) toast.success(r.unassigned ? t("staff.exemptUnassigned", { n: ids.length }) : t("staff.exemptDone", { n: ids.length }), {
        label: t("undo"), run: async () => { await api.staff.setExempt(ids, false); dataChanged(); },
      });
      else toast.success(t("staff.availableDone", { n: ids.length }));
    } catch (e) { toast.fail(e); reload(); }
  };

  const remove = async (ids: number[]) => {
    const ok = await confirm({ title: t("confirmDelete"), body: ids.length === 1 ? rows.find((r) => r.id === ids[0])?.name : t("selected", { n: ids.length }), confirm: t("delete"), danger: true });
    if (!ok) return;
    try {
      const r = await api.staff.delete(ids);
      setSel(new Set());
      dataChanged();
      toast.success(t("deletedN", { n: r.deleted }), { label: t("undo"), run: async () => { await api.staff.restore(r.snapshot); dataChanged(); } });
    } catch (e) { toast.fail(e); }
  };

  const rowMenu = (e: React.MouseEvent, s: Staff) =>
    menu(e, [
      { label: t("edit"), icon: <Pencil />, run: () => setEditing(s) },
      s.exempt
        ? { label: t("staff.makeAvailable"), icon: <ShieldCheck />, run: () => setExempt([s.id], false) }
        : { label: t("staff.makeExempt"), icon: <ShieldOff />, run: () => setExempt([s.id], true) },
      "sep",
      { label: t("delete"), icon: <Trash2 />, danger: true, shortcut: "Del", run: () => remove([s.id]) },
    ]);

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <Page>
      <PageHeader title={t("page.staff")} subtitle={t("staff.subtitle")} actions={<>
        <Button onClick={() => setImporting(true)}><ClipboardPaste />{t("staff.import")}</Button>
        <Button variant="primary" onClick={() => setEditing({})}><UserPlus />{t("staff.add")}</Button>
      </>} />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 size-4 -translate-y-1/2 text-muted" style={{ insetInlineStart: 10 }} />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("search")} className="ps-9" />
        </div>
        <Segmented<Role | ""> value={role} onChange={setRole} options={[{ value: "", label: t("all") }, ...ROLES.map((r) => ({ value: r, label: t(`roleShort.${r}` as Key) }))]} />
        <Select<Status> className="w-44" value={status} onChange={setStatus} ariaLabel={t("staff.status")} options={[
          { value: "", label: t("all") },
          { value: "available", label: t("staff.available") },
          { value: "exempt", label: t("staff.exempt") },
          { value: "assigned", label: t("staff.assigned") },
          { value: "free", label: t("staff.free") },
        ]} />
        <span className="ms-auto text-[13px] text-muted">{t("staff.count", { n: rows.length })}</span>
      </div>

      <Card className="overflow-hidden">
        {!data ? (
          <div className="grid gap-3 p-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-9" />)}</div>
        ) : !rows.length ? (
          query || role || status ? <EmptyState icon={<Search />} title={t("staff.noMatch")} /> : (
            <EmptyState icon={<Users />} title={t("staff.emptyTitle")} body={t("staff.emptyBody")} action={<>
              <Button onClick={() => setImporting(true)}><ClipboardPaste />{t("staff.import")}</Button>
              <Button variant="primary" onClick={() => setEditing({})}><UserPlus />{t("staff.add")}</Button>
            </>} />
          )
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-[13.5px]">
              <thead className="sticky top-0 z-10 bg-surface-2 text-[12px] text-muted">
                <tr className="[&>th]:px-4 [&>th]:py-2.5 [&>th]:text-start [&>th]:font-semibold">
                  <th className="w-10"><Checkbox checked={allSel} indeterminate={!allSel && sel.size > 0} onChange={(v) => setSel(v ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
                  <th>{t("name")}</th>
                  <th>{t("staff.role")}</th>
                  <th>{t("staff.specialty")}</th>
                  <th>{t("staff.hall")}</th>
                  <th className="w-40">{t("staff.exempt")}</th>
                  <th className="w-12" />
                </tr>
              </thead>
              <tbody>
                {rows.map((s, i) => (
                  <tr key={s.id} data-row={s.id} onContextMenu={(e) => rowMenu(e, s)} onDoubleClick={() => setEditing(s)}
                    style={{ ["--i" as string]: Math.min(i, 12) }}
                    className={cn("u-rise border-t border-border transition-colors hover:bg-surface-2 [&>td]:px-4",
                      sel.has(s.id) && "bg-accent-soft/60 hover:bg-accent-soft", focusId === s.id && "ring-2 ring-accent ring-inset")}>
                    <td style={{ paddingBlock: "var(--row-pad)" }}><Checkbox checked={sel.has(s.id)} onChange={() => toggle(s.id)} /></td>
                    <td className={cn("font-medium", s.exempt && "text-muted line-through decoration-muted/50")}>
                      <span className="inline-flex items-center gap-2">{s.name}
                        {s.ground_only && <Badge tone="warning" title={t("staff.groundOnly")}><Accessibility />{t("staff.groundOnlyShort")}</Badge>}
                      </span>
                    </td>
                    <td><Badge tone={s.role === "head" ? "accent" : s.role === "rapporteur" ? "warning" : "neutral"}>{t(`role.${s.role}` as Key)}</Badge></td>
                    <td className="text-muted">{s.specialty || "—"}</td>
                    <td>{s.hall_name ? <Badge tone="success">{s.hall_name}</Badge> : <span className="text-muted">—</span>}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <Switch checked={s.exempt} onChange={(v) => setExempt([s.id], v)} />
                        {s.exempt && <span className="truncate text-xs text-danger">{s.exempt_reason || t("staff.exempt")}</span>}
                      </div>
                    </td>
                    <td className="text-end">
                      <Button size="iconSm" variant="ghost" aria-label={t("edit")} title={t("edit")} onClick={() => setEditing(s)}><Pencil /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <SelectionBar count={sel.size} label={t("selected", { n: sel.size })} onClear={() => setSel(new Set())} clearLabel={t("clearSelection")}>
        <BarAction onClick={() => { setExempt([...sel], true); setSel(new Set()); }}><ShieldOff />{t("staff.makeExempt")}</BarAction>
        <BarAction onClick={() => { setExempt([...sel], false); setSel(new Set()); }}><ShieldCheck />{t("staff.makeAvailable")}</BarAction>
        <BarAction danger onClick={() => remove([...sel])}><Trash2 />{t("delete")}</BarAction>
      </SelectionBar>

      <StaffDialog value={editing} onClose={() => setEditing(null)} />
      <ImportDialog open={importing} onClose={() => setImporting(false)} />
    </Page>
  );
}

function StaffDialog({ value, onClose }: { value: Partial<Staff> | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [f, setF] = useState<Partial<Staff>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const isNew = !value?.id;
  useEffect(() => {
    if (value) { setF({ role: "teacher", exempt: false, ground_only: false, ...value }); setErr(null); setTimeout(() => nameRef.current?.focus(), 30); }
  }, [value]);
  const set = <K extends keyof Staff>(k: K, v: Staff[K]) => setF((o) => ({ ...o, [k]: v }));

  const submit = async (again = false) => {
    setBusy(true);
    setErr(null);
    try {
      const payload = { name: f.name, role: f.role, specialty: f.specialty, exempt: f.exempt, exempt_reason: f.exempt_reason, ground_only: f.ground_only, phone: f.phone, notes: f.notes };
      if (isNew) {
        const s = await api.staff.create(payload);
        toast.success(t("staff.created", { name: s.name }));
      } else {
        await api.staff.update(value!.id!, payload);
        toast.success(t("saved"));
      }
      dataChanged();
      if (again) { setF((o) => ({ role: o.role, exempt: false, specialty: o.specialty })); nameRef.current?.focus(); }
      else onClose();
    } catch (e) { setErr(errorText(t, e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={!!value} onClose={onClose} title={isNew ? t("staff.add") : t("staff.edit")}
      footer={<>
        <Button onClick={onClose}>{t("cancel")}</Button>
        {isNew && <Button loading={busy} onClick={() => submit(true)}><Plus />{t("staff.addAnother")}</Button>}
        <Button variant="primary" loading={busy} onClick={() => submit(false)}>{t("save")}</Button>
      </>}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(isNew); }}>
        <Field label={t("name")} error={err}>
          {(id) => <Input id={id} ref={nameRef} value={f.name ?? ""} aria-invalid={!!err} onChange={(e) => set("name", e.target.value)} />}
        </Field>
        <Field label={t("staff.role")}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ROLES.map((r) => (
              <button key={r} type="button" onClick={() => set("role", r)}
                className={cn("u-press rounded-md border px-2 py-2 text-[13px]", f.role === r ? "border-accent bg-accent-soft font-semibold text-accent-strong dark:text-accent" : "border-border-strong/80 hover:bg-surface-2")}>
                {t(`role.${r}` as Key)}
              </button>
            ))}
          </div>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("staff.specialty")} hint={t("staff.specialtyHint")}>
            {(id) => <Input id={id} value={f.specialty ?? ""} onChange={(e) => set("specialty", e.target.value)} />}
          </Field>
          <Field label={<>{t("staff.phone")} <span className="font-normal text-muted">({t("optional")})</span></>} hint={t("staff.phoneHint")}>
            {(id) => <Input id={id} dir="ltr" value={f.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />}
          </Field>
        </div>
        <div className={cn("rounded-lg border p-3.5 transition-colors", f.ground_only ? "border-warning/30 bg-warning-soft/50" : "border-border")}>
          <Switch checked={!!f.ground_only} onChange={(v) => set("ground_only", v)} label={t("staff.groundOnly")} hint={t("staff.groundOnlyHint")} />
        </div>
        <div className={cn("grid gap-3 rounded-lg border p-3.5 transition-colors", f.exempt ? "border-danger/30 bg-danger-soft/50" : "border-border")}>
          <Switch checked={!!f.exempt} onChange={(v) => set("exempt", v)} label={t("staff.exempt")} hint={t("staff.exemptHint")} />
          {f.exempt && (
            <Field label={t("staff.exemptReason")}>
              {(id) => <Input id={id} value={f.exempt_reason ?? ""} placeholder={t("staff.exemptReasonHint")} onChange={(e) => set("exempt_reason", e.target.value)} />}
            </Field>
          )}
        </div>
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}

const ROLE_WORDS: Record<string, Role> = {
  "رئيس قسم": "head", "رئيس": "head", "مقرر": "rapporteur", "مقرر قسم": "rapporteur", "موظف": "employee", "تدريسي": "teacher",
  head: "head", rapporteur: "rapporteur", employee: "employee", teacher: "teacher",
};

function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [text, setText] = useState("");
  const [role, setRole] = useState<Role>("teacher");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setText(""); }, [open]);
  const rows = useMemo(() => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const parts = l.split(/\t|,|،/).map((x) => x.trim());
    const r = ROLE_WORDS[parts[1]?.toLowerCase?.() ?? ""] ?? ROLE_WORDS[parts[1] ?? ""];
    return { name: parts[0], role: r ?? role, specialty: r ? parts[2] ?? "" : parts[1] ?? "", exempt: (r ? parts[3] : parts[2]) ?? "",
      ground_only: parts.slice(1).some((x) => ["حامل", "أرضي", "طابق أرضي", "طابق أرضي فقط"].includes(x)) ? "1" : "" };
  }).filter((r) => r.name && !["الاسم", "name", "\ufeffالاسم"].includes(r.name.toLowerCase())), [text, role]);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.staff.import(rows);
      toast.success(t("staff.importDone", { added: r.added, skipped: r.skipped.length }));
      dataChanged();
      onClose();
    } catch (e) { toast.fail(e); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} title={t("staff.importTitle")} description={t("staff.importHint")} wide
      footer={<>
        <span className="me-auto text-[13px] text-muted">{t("staff.importPreview", { n: rows.length })}</span>
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button variant="primary" disabled={!rows.length} loading={busy} onClick={submit}>{t("add")}</Button>
      </>}>
      <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
        <Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} className="min-h-72 font-sans"
          placeholder={"م.م. علي حسين\tتدريسي\tهندسة الحاسوب\nهدى سلمان\tموظف"} />
        <div className="grid content-start gap-4">
          <Field label={t("staff.importRole")}>
            <Select<Role> value={role} onChange={setRole} options={ROLES.map((r) => ({ value: r, label: t(`role.${r}` as Key) }))} />
          </Field>
          <div className="max-h-56 overflow-auto rounded-md border border-border">
            {rows.slice(0, 50).map((r, i) => (
              <div key={i} className="flex items-center gap-2 border-b border-border px-2.5 py-1.5 text-[12.5px] last:border-0">
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <Badge>{t(`roleShort.${r.role}` as Key)}</Badge>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
