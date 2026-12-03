import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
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
  { id: "setup", pages: ["dashboard", "staff", "halls"] },
  { id: "work", pages: ["distribution", "reports"] },
  { id: "system", pages: ["settings", "updates"] },
];
export const LOCKED: PageId[] = ["dashboard", "settings"];
const NAV_LAYOUT = 1;
const DEFAULT_NAV: NavPrefs = {
  layout: NAV_LAYOUT, position: "top", size: "full", width: 248,
  order: NAV_GROUPS.flatMap((g) => g.pages), hidden: [], focusButton: true,
};

const K = (k: string) => `unisched.${k}`;
const read = <T,>(k: string, d: T): T => (localStorage.getItem(K(k)) as T | null) ?? d;

function readNav(): NavPrefs {
  try {
    const n = JSON.parse(localStorage.getItem(K("nav")) || "null") as NavPrefs | null;
    if (!n || n.layout !== NAV_LAYOUT) return DEFAULT_NAV;
    const all = DEFAULT_NAV.order;
    const order = [...n.order.filter((p) => all.includes(p)), ...all.filter((p) => !n.order.includes(p))];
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
  setNav: (patch: Partial<NavPrefs>) => void;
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
    setP((o) => ({ ...o, [k]: v }));
  }, []);
  const setNav = useCallback((patch: Partial<NavPrefs>) => {
    setP((o) => {
      const nav = { ...o.nav, ...patch };
      localStorage.setItem(K("nav"), JSON.stringify(nav));
      return { ...o, nav };
    });
  }, []);
  const resetNav = useCallback(() => {
    localStorage.removeItem(K("nav"));
    setP((o) => ({ ...o, nav: DEFAULT_NAV }));
  }, []);
  const v = useMemo(() => ({ ...p, set, setNav, resetNav, resolvedTheme }), [p, set, setNav, resetNav, resolvedTheme]);
  return <PrefsCtx.Provider value={v}>{children}</PrefsCtx.Provider>;
}

export function usePrefs() {
  const c = useContext(PrefsCtx);
  if (!c) throw new Error("PrefsProvider missing");
  return c;
}
