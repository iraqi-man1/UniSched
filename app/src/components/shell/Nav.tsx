import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownCircle, Maximize2, Moon, Search, Sun } from "lucide-react";
import { cn, isTauri } from "../../lib/utils";
import { useI18n, type Key } from "../../lib/i18n";
import { navigate, type PageId } from "../../lib/router";
import { NAV_GROUPS, usePrefs } from "../../lib/prefs";
import { PAGE_ICONS } from "./nav-items";
import { WindowControls, dragProps } from "./WindowControls";
import { Kbd } from "../ui/controls";

interface Props {
  page: PageId; badges: Record<string, number>; version: string; updateAvailable: boolean;
  onSearch: () => void; onFocus: () => void;
  /** name the bar for View Transitions (off inside the auto-hide wrapper) */
  vt?: boolean;
}

/** Offset of el inside box in CSS pixels, unaffected by zoom or display scaling
 *  (getBoundingClientRect would include them and leave the pill between two items). */
export function offsetWithin(el: HTMLElement, box: HTMLElement) {
  let x = 0, y = 0;
  for (let n: HTMLElement | null = el; n && n !== box; n = n.offsetParent as HTMLElement | null) {
    x += n.offsetLeft; y += n.offsetTop;
    if (!box.contains(n.offsetParent)) break;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

/** The pill glides only after the real font is in (item widths change when it arrives). */
function useGlideAfterFonts() {
  const [glide, setGlide] = useState(false);
  useEffect(() => {
    let tm = 0;
    void (document.fonts?.ready ?? Promise.resolve()).then(() => { tm = window.setTimeout(() => setGlide(true), 120); });
    return () => clearTimeout(tm);
  }, []);
  return glide;
}

function useGroups() {
  const { nav } = usePrefs();
  return NAV_GROUPS.map((g) => ({
    id: g.id,
    pages: nav.order.filter((p) => g.pages.includes(p) && !nav.hidden.includes(p)),
  })).filter((g) => g.pages.length);
}

function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, set } = usePrefs();
  const { t } = useI18n();
  return (
    <button title={t("theme")} aria-label={t("theme")} onClick={() => set("theme", resolvedTheme === "dark" ? "light" : "dark")}
      className={cn("u-press grid size-8 place-items-center rounded-md text-sidebar-fg hover:bg-sidebar-hover hover:text-sidebar-strong [&_svg]:size-4", className)}>
      {resolvedTheme === "dark" ? <Sun /> : <Moon />}
    </button>
  );
}

function Badge({ n }: { n?: number }) {
  if (!n) return null;
  return (
    <span key={n} className="u-badge-pulse tabular grid h-[18px] min-w-[18px] place-items-center rounded-full bg-warning px-1 text-[10.5px] font-bold leading-none text-black">
      {n > 99 ? "99+" : n}
    </span>
  );
}

/** The default top bar. Never scrolls: it compacts step by step when labels don't fit. */
export function TopBar({ page, badges, version, updateAvailable, onSearch, onFocus, vt = true }: Props) {
  const { t, dir } = useI18n();
  const { nav } = usePrefs();
  const groups = useGroups();
  const wrap = useRef<HTMLDivElement>(null);
  const items = useRef<HTMLDivElement>(null);
  const [level, setLevel] = useState(0); // 0 full … 4 icons only
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  const animate = useGlideAfterFonts();
  const [wide, setWide] = useState(() => innerWidth >= 1536);
  const [fontsReady, setFontsReady] = useState(false);

  const measure = useCallback(() => {
    const box = wrap.current, row = items.current;
    if (!box || !row) return;
    setWide(innerWidth >= 1536);
    // try from the most generous level and go down until it fits
    let l = 0;
    const fits = () => row.scrollWidth <= box.clientWidth + 1;
    for (l = 0; l <= 4; l++) {
      row.dataset.level = String(l);
      if (fits()) break;
    }
    setLevel(Math.min(l, 4));
  }, []);

  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [measure, groups.length, nav.order.join(), nav.hidden.join(), t]);

  useLayoutEffect(() => {
    const box = items.current;
    const el = box?.querySelector<HTMLElement>(`[data-page="${page}"]`);
    if (!box || !el) return setPill(null);
    const o = offsetWithin(el, box);
    setPill({ left: o.x, width: o.w });
  }, [page, level, groups.length, t, fontsReady, nav.size]);

  useEffect(() => {
    document.fonts?.ready.then(() => { measure(); setFontsReady(true); });
  }, [measure]);

  const labelHidden = (p: PageId) =>
    nav.size === "icons" || level >= 4 || (level === 3 && p !== page) || (level === 2 && ["settings", "updates"].includes(p));

  return (
    <header {...dragProps} className={cn("select-none-chrome relative z-30 flex h-14 shrink-0 items-center gap-1 bg-sidebar text-sidebar-fg",
      dir === "rtl" && isTauri() ? "pe-2 ps-0" : "pe-0 ps-4")}
      style={{ borderBottom: "1px solid var(--sidebar-line)", viewTransitionName: vt ? "nav-top" : undefined } as React.CSSProperties}>
      {/* window controls always sit on the right edge, as in Windows: in Arabic that is the start of the bar */}
      {dir === "rtl" && <WindowControls className="me-3 h-14" />}
      <div {...dragProps} className="flex shrink-0 items-center gap-2.5 pe-4">
        <img src="/icon.svg" alt="" className="pointer-events-none size-7" />
        <span className="pointer-events-none font-kufi text-[18px] font-bold text-sidebar-strong">UniSched</span>
      </div>
      <div ref={wrap} {...dragProps} className="relative flex h-full min-w-0 flex-1 items-center overflow-hidden">
        <div ref={items} className="relative flex items-center" data-level={level}>
          {pill && (
            <span className={cn("nav-pill absolute top-1/2 h-8 -translate-y-1/2 rounded-md bg-sidebar-2", !animate && "no-anim")} style={{ left: pill.left, width: pill.width }}>
              <span className="absolute inset-x-2.5 -bottom-[11px] h-[3px] rounded-full bg-accent-on-dark" />
            </span>
          )}
          {groups.map((g, gi) => (
            <div key={g.id} className="flex items-center">
              {gi > 0 && <span className="mx-1.5 h-5 w-px bg-sidebar-line" />}
              {g.pages.map((p) => {
                const Icon = PAGE_ICONS[p];
                const active = p === page;
                const label = t(`page.${p}` as Key);
                const hidden = labelHidden(p);
                return (
                  <button
                    key={p} data-page={p} data-sys={["settings", "updates"].includes(p) || undefined}
                    onClick={() => navigate(p)} title={hidden ? label : undefined} aria-label={label}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "nav-item group relative z-10 flex h-8 items-center gap-2 whitespace-nowrap rounded-md px-2.5 text-[12.5px] transition-colors",
                      active ? "font-semibold text-sidebar-strong" : "text-sidebar-fg hover:text-sidebar-strong",
                    )}
                  >
                    <Icon className={cn("size-4 transition-colors", active ? "text-accent-on-dark" : "text-sidebar-muted group-hover:text-sidebar-fg")} />
                    {nav.size !== "icons" && <span className="nav-label u-nav-label">{label}</span>}
                    <Badge n={badges[p]} />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div {...dragProps} className="h-full flex-1" />
      </div>
      <div className="flex shrink-0 items-center gap-1 ps-2">
        {updateAvailable && (
          <button title={t("update")} onClick={() => navigate("updates")} className="u-pop grid size-8 place-items-center rounded-md text-accent-on-dark hover:bg-sidebar-hover">
            <ArrowDownCircle className="size-[18px]" />
          </button>
        )}
        <button title={`${t("searchShort")} (Ctrl K)`} aria-label={t("searchShort")} onClick={onSearch} className="u-press grid size-8 place-items-center rounded-md text-sidebar-fg hover:bg-sidebar-hover hover:text-sidebar-strong">
          <Search className="size-4" />
        </button>
        {nav.focusButton && (
          <button title={`${t("kb.focus")} (F11)`} aria-label={t("kb.focus")} onClick={onFocus} className="u-press grid size-8 place-items-center rounded-md text-sidebar-fg hover:bg-sidebar-hover hover:text-sidebar-strong">
            <Maximize2 className="size-4" />
          </button>
        )}
        <ThemeToggle />
        {wide && (
          <span dir="ltr" className="pointer-events-none mx-2 border-s border-sidebar-line ps-3 text-[11px] text-sidebar-muted">v{version}</span>
        )}
        {dir === "ltr" && <WindowControls className="ms-1 h-14" />}
      </div>
    </header>
  );
}

/** Side bar (start or end edge), full or icons only, resizable. */
export function SideBar({ page, badges, version, updateAvailable, onSearch, onFocus, side, vt = true }: Props & { side: "start" | "end" }) {
  const { t } = useI18n();
  const { nav, setNav } = usePrefs();
  const groups = useGroups();
  const icons = nav.size === "icons";
  const width = icons ? 68 : nav.width;
  const list = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ top: number; height: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const glide = useGlideAfterFonts();
  const { dir } = useI18n();

  useLayoutEffect(() => {
    const box = list.current;
    const el = box?.querySelector<HTMLElement>(`[data-page="${page}"]`);
    if (!box || !el) return setPill(null);
    const o = offsetWithin(el, box);
    setPill({ top: o.y, height: o.h });
  }, [page, icons, groups.length, t]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = width;
    // the edge we drag is the inner one: moving away from the side widens the bar
    const sign = (side === "start") === (dir === "rtl") ? -1 : 1;
    setDragging(true); // the width follows the pointer exactly: no transition while dragging
    const move = (ev: PointerEvent) => {
      const w = w0 + (ev.clientX - x0) * sign;
      if (w < 150) setNav({ size: "icons" }, false);
      else setNav({ size: "full", width: Math.max(200, Math.min(340, w)) }, false);
    };
    const up = () => { setDragging(false); removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };

  return (
    <aside
      className="select-none-chrome relative flex shrink-0 flex-col bg-sidebar text-sidebar-fg"
      style={{ width, transition: dragging ? "none" : "width 300ms var(--ease-out)", order: side === "start" ? 0 : 2,
        [side === "start" ? "borderInlineEnd" : "borderInlineStart"]: "1px solid var(--sidebar-line)",
        viewTransitionName: vt ? `nav-${side}` : undefined } as React.CSSProperties}
    >
      <div className={cn("px-4 pt-5 pb-4", icons && "px-0 text-center")}>
        {icons ? <img src="/icon.svg" alt="UniSched" className="mx-auto size-8" /> : (
          <div className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="" className="size-8" />
            <div className="min-w-0">
              <div className="font-kufi text-[19px] font-bold leading-tight text-sidebar-strong">UniSched</div>
              <div className="truncate text-[11px] text-sidebar-muted">{t("tagline")}</div>
            </div>
          </div>
        )}
      </div>
      <div className={cn("px-3 pb-3", icons && "px-2")}>
        <button onClick={onSearch} title={icons ? t("searchShort") : undefined}
          className={cn("u-press flex h-9 w-full items-center gap-2 rounded-md border border-sidebar-line px-2.5 text-[13px] text-sidebar-muted hover:bg-sidebar-hover", icons && "justify-center px-0")}>
          <Search className="size-4 shrink-0" />
          {!icons && <><span className="flex-1 text-start">{t("search")}</span><Kbd className="border-sidebar-line bg-transparent text-sidebar-muted">Ctrl K</Kbd></>}
        </button>
      </div>
      <nav ref={list} className="on-bar relative flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3">
        {pill && (
          <span className={cn("nav-pill absolute inset-x-3 rounded-md bg-sidebar-2", !glide && "no-anim")} style={{ top: pill.top, height: pill.height }}>
            <span className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-accent-on-dark" />
          </span>
        )}
        {groups.map((g) => (
          <div key={g.id} className="mb-3">
            {!icons && <div className="u-nav-label px-2.5 pt-1 pb-1.5 text-[11px] font-semibold text-sidebar-muted">{t(`group.${g.id}` as Key)}</div>}
            {g.pages.map((p) => {
              const Icon = PAGE_ICONS[p];
              const active = p === page;
              const label = t(`page.${p}` as Key);
              return (
                <button key={p} data-page={p} onClick={() => navigate(p)} title={icons ? label : undefined} aria-label={label}
                  className={cn("group relative z-10 flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[13.5px] transition-colors",
                    icons && "justify-center px-0",
                    active ? "font-semibold text-sidebar-strong" : "text-sidebar-fg hover:bg-sidebar-hover hover:text-sidebar-strong")}>
                  <Icon className={cn("size-4 shrink-0", active ? "text-accent-on-dark" : "text-sidebar-muted group-hover:text-sidebar-fg")} />
                  {!icons && <span className="u-nav-label flex-1 truncate text-start">{label}</span>}
                  {!icons ? <Badge n={badges[p]} /> : badges[p] ? <span className="absolute top-1 end-2 size-2 rounded-full bg-warning" /> : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
      <div className={cn("flex items-center gap-1 border-t border-sidebar-line px-3 py-2.5", icons && "flex-col px-2")}>
        <ThemeToggle />
        {nav.focusButton && (
          <button title={t("kb.focus")} onClick={onFocus} className="u-press grid size-8 place-items-center rounded-md text-sidebar-fg hover:bg-sidebar-hover"><Maximize2 className="size-4" /></button>
        )}
        {updateAvailable && (
          <button title={t("update")} onClick={() => navigate("updates")} className="u-pop grid size-8 place-items-center rounded-md text-accent-on-dark hover:bg-sidebar-hover"><ArrowDownCircle className="size-4" /></button>
        )}
        {!icons && <span dir="ltr" className="ms-auto text-[11px] text-sidebar-muted">v{version}</span>}
      </div>
      <div onPointerDown={startResize} className="absolute inset-y-0 z-20 w-1.5 cursor-col-resize hover:bg-accent-on-dark/40"
        style={{ [side === "start" ? "insetInlineEnd" : "insetInlineStart"]: -3 }} />
    </aside>
  );
}

/** Auto-hide: the bar waits just outside its edge. A 3 px accent line marks the middle third of the edge;
 *  touching the 8 px strip slides the bar in (420 ms); leaving it waits 380 ms before it slides away. */
export function AutoHide({ side, children }: { side: "top" | "start" | "end"; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = () => { clearTimeout(timer.current); setOpen(true); };
  const hide = () => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(false), 380); };
  const vertical = side !== "top";
  const pos = side === "top" ? "inset-x-0 top-0" : side === "start" ? "inset-y-0 start-0" : "inset-y-0 end-0";
  const hidden = side === "top" ? "u-hide-top" : side === "start" ? "u-hide-start" : "u-hide-end";
  return (
    <>
      <div aria-hidden onPointerEnter={show} className={cn("fixed z-40", pos, vertical ? "w-2" : "h-2")}>
        <span className={cn("absolute rounded-full bg-accent/60 transition-opacity duration-300", open ? "opacity-0" : "opacity-100",
          vertical ? "inset-y-1/3 w-[3px]" : "inset-x-1/3 h-[3px]", side === "start" ? "start-0" : side === "end" ? "end-0" : "top-0")} />
      </div>
      <div onPointerEnter={show} onPointerLeave={hide}
        className={cn("fixed z-50 flex transition-transform duration-[420ms] ease-[var(--ease-out)]", pos, vertical ? "h-full" : "flex-col",
          open ? "shadow-2xl" : hidden)}>
        {children}
      </div>
    </>
  );
}
