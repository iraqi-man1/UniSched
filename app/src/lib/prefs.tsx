import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { PageId } from "./router";

/** Appearance and navigation preferences, stored in localStorage with the app prefix. */
export type Theme = "light" | "dark" | "system";
export type Accent = "green" | "blue" | "orange" | "graphite";
export type NavTone = "dark" | "light" | "accent";
export type Backdrop = "none" | "paper" | "dots" | "gradient";
export type Density = "comfortable" | "medium" | "compact";
export type Motion = "system" | "reduce";
export type NavPos = "top" | "start" | "end";
export type NavSize = "full" | "icons" | "autohide";

export interface NavPrefs {
  layout: number;
  position: NavPos;
  size: NavSize;
  width: number;
  order: PageId[];
  hidden: PageId[];
  focusButton: boolean;
}

export const NAV_GROUPS: { id: "setup" | "work" | "system"; pages: PageId[] }[] = [
  { id: "setup", pages: ["dashboard", "staff", "halls", "students"] },
  { id: "work", pages: ["exams", "distribution", "reports", "stats"] },
  { id: "system", pages: ["settings", "updates"] },
];
export const LOCKED: PageId[] = ["dashboard", "settings"];
const NAV_LAYOUT = 1;
const DEFAULT_NAV: NavPrefs = {
  layout: NAV_LAYOUT, position: "top", size: "full", width: 248,
  order: NAV_GROUPS.flatMap((g) => g.pages), hidden: [], focusButton: true,
};

const K = (k: string) => `unisched.${k}`;

/** True when motion is off: the app's own setting, or the system's when the app follows it. */
export function motionReduced() {
  const m = document.documentElement.dataset.motion;
  return m === "reduce" || (m !== "full" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/** Run a layout change as a View Transition: the old bar slides out through its edge,
 *  the new one slides in from its own, and the page glides to its new box. */
export function withTransition(change: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!doc.startViewTransition || motionReduced()) { change(); return; }
  doc.startViewTransition(() => flushSync(change));
}

/** Colours cross-fade for 320 ms when the theme or accent changes. */
export function animateThemeChange() {
  if (motionReduced()) return;
  const root = document.documentElement;
  root.classList.add("u-theme-anim");
  setTimeout(() => root.classList.remove("u-theme-anim"), 380);
}
const read = <T,>(k: string, d: T): T => (localStorage.getItem(K(k)) as T | null) ?? d;

function readNav(): NavPrefs {
  try {
    const n = JSON.parse(localStorage.getItem(K("nav")) || "null") as NavPrefs | null;
    if (!n || n.layout !== NAV_LAYOUT) return DEFAULT_NAV;
    const all = DEFAULT_NAV.order;
    // a page added in a newer version goes after the page it follows by default
    const order = n.order.filter((p) => all.includes(p));
    all.forEach((p, i) => { if (!order.includes(p)) order.splice(i ? order.indexOf(all[i - 1]) + 1 : 0, 0, p); });
    return { ...DEFAULT_NAV, ...n, order, hidden: n.hidden.filter((p) => !LOCKED.includes(p)) };
  } catch {
    return DEFAULT_NAV;
  }
}

interface Prefs {
  theme: Theme; accent: Accent; navTone: NavTone; backdrop: Backdrop; density: Density; zoom: number; motion: Motion;
  nav: NavPrefs; autoUpdate: boolean;
}
type Ctx = Prefs & {
  set: <K extends keyof Prefs>(k: K, v: Prefs[K]) => void;
  setNav: (patch: Partial<NavPrefs>, animate?: boolean) => void;
  resetNav: () => void;
  resolvedTheme: "light" | "dark";
};
const PrefsCtx = createContext<Ctx | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [p, setP] = useState<Prefs>(() => ({
    theme: read<Theme>("theme", "light"),
    accent: read<Accent>("accent", "green"),
    navTone: read<NavTone>("navTone", "dark"),
    backdrop: read<Backdrop>("backdrop", "none"),
    density: read<Density>("density", "comfortable"),
    zoom: Number(read("zoom", "100")),
    motion: read<Motion>("motion", "system"),
    nav: readNav(),
    autoUpdate: read("autoUpdate", "1") === "1",
  }));
  const [sysDark, setSysDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const m = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSysDark(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const resolvedTheme = p.theme === "system" ? (sysDark ? "dark" : "light") : p.theme;

  useEffect(() => {
    const h = document.documentElement;
    h.dataset.theme = resolvedTheme;
    h.dataset.accent = p.accent;
    h.dataset.navtone = p.navTone;
    h.dataset.backdrop = p.backdrop;
    h.dataset.density = p.density;
    h.dataset.motion = p.motion;
    h.style.fontSize = `${(16 * p.zoom) / 100}px`;
  }, [p, resolvedTheme]);

  const set = useCallback(<K extends keyof Prefs>(k: K, v: Prefs[K]) => {
    if (k !== "nav") localStorage.setItem(K(k), k === "autoUpdate" ? (v ? "1" : "0") : String(v));
    if (k === "theme" || k === "accent" || k === "navTone") animateThemeChange();
    setP((o) => ({ ...o, [k]: v }));
  }, []);
  const navNow = useRef(p.nav);
  navNow.current = p.nav;
  /** Moving the bar uses the View Transition; a side bar changing only its size animates its width in CSS. */
  const setNav = useCallback((patch: Partial<NavPrefs>, animate = true) => {
    const apply = () => setP((o) => {
      const nav = { ...o.nav, ...patch };
      localStorage.setItem(K("nav"), JSON.stringify(nav));
      return { ...o, nav };
    });
    const cur = navNow.current;
    const side = cur.position === "start" || cur.position === "end";
    const sizeOnly = Object.keys(patch).every((k) => k === "size" || k === "width");
    const layout = Object.keys(patch).some((k) => k === "position" || k === "size");
    if (animate && layout && !(sizeOnly && side && patch.size !== "autohide" && cur.size !== "autohide")) withTransition(apply);
    else apply();
  }, []);
  const resetNav = useCallback(() => withTransition(() => {
    localStorage.removeItem(K("nav"));
    setP((o) => ({ ...o, nav: DEFAULT_NAV }));
  }), []);
  const v = useMemo(() => ({ ...p, set, setNav, resetNav, resolvedTheme }), [p, set, setNav, resetNav, resolvedTheme]);
  return <PrefsCtx.Provider value={v}>{children}</PrefsCtx.Provider>;
}

export function usePrefs() {
  const c = useContext(PrefsCtx);
  if (!c) throw new Error("PrefsProvider missing");
  return c;
}
