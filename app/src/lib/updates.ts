import { useEffect, useState } from "react";
import { api } from "./engine";
import type { UpdateInfo } from "./types";

const KEY = "unisched.updateCheckedAt";
const SIX_HOURS = 6 * 3600 * 1000;
let latest: UpdateInfo | null = null;
const subs = new Set<(u: UpdateInfo | null) => void>();
export const publishUpdate = (u: UpdateInfo | null) => { latest = u; subs.forEach((f) => f(u)); };

export function useUpdateInfo() {
  const [u, setU] = useState<UpdateInfo | null>(latest);
  useEffect(() => { subs.add(setU); return () => void subs.delete(setU); }, []);
  return u;
}

/** 4 s after start, at most every 6 hours, unless turned off. */
export function useAutoUpdateCheck(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const last = Number(localStorage.getItem(KEY) || 0);
    if (Date.now() - last < SIX_HOURS) return;
    const t = setTimeout(async () => {
      try {
        publishUpdate(await api.updates.check());
        localStorage.setItem(KEY, String(Date.now()));
      } catch { /* quiet: the Updates page shows errors */ }
    }, 4000);
    return () => clearTimeout(t);
  }, [enabled]);
}
