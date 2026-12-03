import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useRoute, type PageId } from "./lib/router";
import { usePrefs, withTransition } from "./lib/prefs";
import { useI18n } from "./lib/i18n";
import { api, onEngineState } from "./lib/engine";
import { isTauri } from "./lib/utils";
import { useDataChanged } from "./lib/useAsync";
import { useAutoUpdateCheck, useUpdateInfo } from "./lib/updates";
import { AutoHide, SideBar, TopBar } from "./components/shell/Nav";
import { SlimTitleBar } from "./components/shell/WindowControls";
import { Palette } from "./components/shell/Palette";
import { Shortcuts } from "./components/shell/Shortcuts";
import { EngineError } from "./components/shell/EngineError";
import { TooltipLayer } from "./components/ui/tooltip";
import { Skeleton } from "./components/ui/misc";
import Dashboard from "./pages/Dashboard";
import { VERSION } from "./lib/version";

const pages: Record<PageId, React.LazyExoticComponent<React.ComponentType<{ id?: string }>> | React.ComponentType<{ id?: string }>> = {
  dashboard: Dashboard,
  staff: lazy(() => import("./pages/Staff")),
  halls: lazy(() => import("./pages/Halls")),
  distribution: lazy(() => import("./pages/Distribution")),
  reports: lazy(() => import("./pages/Reports")),
  settings: lazy(() => import("./pages/Settings")),
  updates: lazy(() => import("./pages/Updates")),
};


export default function App() {
  const route = useRoute();
  const { nav, zoom, set, autoUpdate } = usePrefs();
  const { t } = useI18n();
  const [palette, setPalette] = useState(false);
  const [keys, setKeys] = useState(false);
  const [focus, setFocusState] = useState(false);
  // focus mode goes through the same View Transition as moving the bar
  const setFocus = useCallback((v: boolean | ((f: boolean) => boolean)) => withTransition(() => setFocusState(v)), []);
  const [down, setDown] = useState<{ detail?: string } | null>(null);
  const [badges, setBadges] = useState<Record<string, number>>({});
  const [zoomPill, setZoomPill] = useState<number | null>(null);
  const main = useRef<HTMLElement>(null);
  const update = useUpdateInfo();
  useAutoUpdateCheck(autoUpdate);

  useEffect(() => onEngineState((isDown, detail) => setDown(isDown ? { detail } : null)), []);

  const refreshBadges = useCallback(() => { api.navBadges().then(setBadges).catch(() => {}); }, []);
  useEffect(() => { refreshBadges(); const i = setInterval(refreshBadges, 8000); return () => clearInterval(i); }, [refreshBadges]);
  useDataChanged(refreshBadges);

  // a new page always opens at its top, before paint, so there is no visible jump
  const routeKey = `${route.page}/${route.id ?? ""}`;
  useLayoutEffect(() => { main.current?.scrollTo({ top: 0 }); }, [routeKey]);

  // no browser defaults: our own context menu only
  useEffect(() => {
    const block = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest("input, textarea")) e.preventDefault();
    };
    addEventListener("contextmenu", block);
    return () => removeEventListener("contextmenu", block);
  }, []);

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest("input, textarea, [contenteditable]");
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
      else if (mod && e.key.toLowerCase() === "n") { e.preventDefault(); dispatchEvent(new Event("unisched:new")); }
      else if (mod && (e.key === "=" || e.key === "+")) { e.preventDefault(); const z = Math.min(140, zoom + 10); set("zoom", z); flashZoom(z); }
      else if (mod && e.key === "-") { e.preventDefault(); const z = Math.max(80, zoom - 10); set("zoom", z); flashZoom(z); }
      else if (mod && e.key === "0") { e.preventDefault(); set("zoom", 100); flashZoom(100); }
      else if (e.key === "F11") { e.preventDefault(); setFocus((f) => !f); }
      else if (e.key === "Escape" && focus && !document.querySelector("dialog[open]")) setFocus(false);
      else if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); history.back(); }
      else if (e.altKey && e.key === "ArrowRight") { e.preventDefault(); history.forward(); }
      else if (e.key === "?" && !typing && !mod) { e.preventDefault(); setKeys(true); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [zoom, set, focus]);

  const zoomTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flashZoom = (z: number) => { setZoomPill(z); clearTimeout(zoomTimer.current); zoomTimer.current = setTimeout(() => setZoomPill(null), 1100); };

  // closing: shrink, blur and fade, "your work is saved", then destroy
  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | undefined;
    (async () => {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const w = getCurrentWindow();
      un = await w.onCloseRequested(async (e) => {
        e.preventDefault();
        const reduce = document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches;
        document.documentElement.classList.add("closing");
        const o = document.createElement("div");
        o.style.cssText = "position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:#161b24;opacity:0;transition:opacity 400ms";
        o.innerHTML = `<div style="display:grid;justify-items:center;gap:16px"><img src="/icon.svg" style="width:96px;height:96px;filter:drop-shadow(0 12px 24px rgba(0,0,0,.5))"/><div style="font:600 15px 'Noto Kufi Arabic',sans-serif;color:#fff">${t("closingSaved")}</div></div>`;
        document.body.appendChild(o);
        requestAnimationFrame(() => (o.style.opacity = "1"));
        setTimeout(() => w.destroy(), reduce ? 150 : 700);
      });
    })();
    return () => un?.();
  }, [t]);

  const Current = pages[route.page];
  const content = down ? <EngineError detail={down.detail} onBack={() => setDown(null)} /> : (
    <Suspense fallback={<div className="mx-auto max-w-[1680px] px-8 py-8"><Skeleton className="mb-3 h-7 w-56" /><Skeleton className="mb-8 h-4 w-80" /><Skeleton className="h-64 w-full" /></div>}>
      {/* key = page + record: changing it remounts the wrapper and replays the page fade */}
      <div key={routeKey} className="u-page min-h-full">
        <Current id={route.id} />
      </div>
    </Suspense>
  );

  const barProps = {
    page: route.page, badges, version: VERSION, updateAvailable: !!update?.available,
    onSearch: () => setPalette(true), onFocus: () => setFocus(true),
  };
  const auto = nav.size === "autohide";
  const showTop = nav.position === "top" && !focus && !auto;
  const showSide = nav.position !== "top" && !focus && !auto;

  return (
    <div className="flex h-full flex-col">
      {(!showTop) && <SlimTitleBar version={VERSION} />}
      {showTop && <TopBar {...barProps} />}
      {auto && !focus && (
        <AutoHide side={nav.position}>
          {nav.position === "top" ? <TopBar {...barProps} vt={false} /> : <SideBar {...barProps} side={nav.position} vt={false} />}
        </AutoHide>
      )}
      <div className="flex min-h-0 flex-1">
        {showSide && <SideBar {...barProps} side={nav.position as "start" | "end"} />}
        <main ref={main} className="page-area relative min-w-0 flex-1 overflow-auto overscroll-contain [scrollbar-gutter:stable]"
          style={{ order: 1, viewTransitionName: "main" } as React.CSSProperties}>
          {content}
        </main>
      </div>

      {focus && (
        <button onClick={() => setFocus(false)} className="u-pop fixed top-10 left-1/2 z-50 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-surface/90 px-3.5 py-1.5 text-[12.5px] shadow-lg backdrop-blur hover:bg-surface">
          <X className="size-3.5" />{t("focusExit")}
        </button>
      )}
      {zoomPill !== null && (
        <div className="pointer-events-none fixed top-1/2 left-1/2 z-[9999] -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/75 px-5 py-2 text-[15px] font-semibold text-white" style={{ animation: "u-fade 150ms" }}>
          <span dir="ltr" className="tabular">{zoomPill} %</span>
        </div>
      )}
      <Palette open={palette} onClose={() => setPalette(false)} />
      <Shortcuts open={keys} onClose={() => setKeys(false)} />
      <TooltipLayer />
    </div>
  );
}
