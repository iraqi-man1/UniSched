import { useEffect, useMemo, useRef, useState } from "react";
import { Building2, CornerDownLeft, Search, User } from "lucide-react";
import { api } from "../../lib/engine";
import { useI18n, type Key } from "../../lib/i18n";
import { navigate, PAGES } from "../../lib/router";
import { cn, debounce } from "../../lib/utils";
import { PAGE_ICONS } from "./nav-items";
import type { SearchHit } from "../../lib/types";
import { Kbd } from "../ui/controls";

/** Ctrl+K: pages, people and halls. */
export function Palette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); setQ(""); setHits([]); setActive(0); setTimeout(() => input.current?.focus(), 10); }
    if (!open && d.open) d.close();
  }, [open]);

  const search = useMemo(() => debounce((s: string) => api.search(s).then(setHits).catch(() => setHits([])), 140), []);
  useEffect(() => { if (q.trim()) search(q); else setHits([]); setActive(0); }, [q, search]);

  const pages = PAGES.filter((p) => t(`page.${p}` as Key).toLowerCase().includes(q.trim().toLowerCase()));
  const items = [
    ...pages.map((p) => ({ key: `p-${p}`, icon: PAGE_ICONS[p], label: t(`page.${p}` as Key), hint: "", run: () => navigate(p), group: t("pal.pages") })),
    ...hits.map((h) => ({
      key: `${h.type}-${h.id}`, icon: h.type === "staff" ? User : Building2, label: h.title, hint: h.hint, group: t("pal.results"),
      run: () => navigate(h.type === "staff" ? "staff" : "halls", h.id),
    })),
  ];
  const run = (i: number) => { const it = items[i]; if (it) { onClose(); it.run(); } };
  let lastGroup = "";

  return (
    <dialog ref={ref} className="u-dlg" onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => e.target === ref.current && onClose()}
      style={{ margin: "12vh auto auto" }}>
      {open && (
        <div className="u-dialog w-[min(92vw,600px)] overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
          <div className="flex items-center gap-3 border-b border-border px-4">
            <Search className="size-4 text-muted" />
            <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("pal.placeholder")}
              className="h-12 flex-1 bg-transparent text-[14px] outline-none focus:outline-none focus-visible:outline-none"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
                if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
                if (e.key === "Enter") { e.preventDefault(); run(active); }
              }} />
            <Kbd>Esc</Kbd>
          </div>
          <div className="max-h-[50vh] overflow-auto p-1.5">
            {!items.length && <div className="px-3 py-8 text-center text-[13px] text-muted">{t("pal.empty")}</div>}
            {items.map((it, i) => {
              const head = it.group !== lastGroup ? it.group : null;
              lastGroup = it.group;
              const Icon = it.icon;
              return (
                <div key={it.key}>
                  {head && <div className="px-2.5 pt-2 pb-1 text-[11px] font-semibold text-muted">{head}</div>}
                  <button onMouseEnter={() => setActive(i)} onClick={() => run(i)}
                    className={cn("flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-start text-[13.5px]", i === active && "bg-surface-2")}>
                    <Icon className="size-4 text-muted" />
                    <span className="flex-1 truncate">{it.label}</span>
                    {it.hint && <span className="truncate text-xs text-muted">{it.hint}</span>}
                    {i === active && <CornerDownLeft className="size-3.5 text-muted" />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </dialog>
  );
}
