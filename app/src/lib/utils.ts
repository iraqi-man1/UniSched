import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: A) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Western digits, grouped, for counts. */
export const num = (n: number) => new Intl.NumberFormat("en-US").format(n);

export function fmtDate(iso: string, lang: string) {
  const d = new Date(iso.includes("T") || iso.endsWith("Z") ? iso : iso.replace(" ", "T") + "Z");
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-IQ-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(d);
}

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Show a floating menu in the browser's top layer, so an open dialog cannot cover it. */
export function onTop(el: HTMLElement | null) {
  if (!el || !("showPopover" in el)) return;
  if (!el.hasAttribute("popover")) el.setAttribute("popover", "manual");
  if (!el.matches(":popover-open")) el.showPopover();
}
