import type { HallRow } from "./types";

/** Rows sit side by side front to back; two neighbours with the same group (stage, subject or specialty) can copy. */
const key = (r: HallRow) => (r.kind === "empty" || !r.label ? "" : `${r.kind}:${r.label}`);

/** Rows that have the same group as the row in front of them. */
export function clashes(rows: HallRow[]): Set<number> {
  const out = new Set<number>();
  rows.forEach((r, i) => { if (i && key(r) && key(r) === key(rows[i - 1])) { out.add(i); out.add(i - 1); } });
  return out;
}

/** Rows cycling through the groups: 1, 2, 3, 1, 2, 3… */
export const cycleRows = (count: number, seats: number, groups: { kind: HallRow["kind"]; label: string }[]): HallRow[] =>
  groups.length ? Array.from({ length: count }, (_, i) => ({ ...groups[i % groups.length], seats })) : [];

/**
 * The same rows in an order where no two neighbours share a group, when that is possible.
 * Empty rows stay where they are (they already part their neighbours). With `random`, a
 * different good order each time; otherwise the group with most rows left goes first.
 */
export function arrangeRows(rows: HallRow[], random = false): HallRow[] {
  const pool = new Map<string, HallRow[]>();
  for (const r of rows) if (key(r)) pool.set(key(r), [...(pool.get(key(r)) ?? []), r]);
  if (random) for (const list of pool.values()) list.sort(() => Math.random() - 0.5);
  const out: HallRow[] = [];
  let left = rows.filter((r) => key(r)).length;
  for (let i = 0; i < rows.length; i++) {
    if (!key(rows[i])) { out.push(rows[i]); continue; }
    const prev = i ? key(out[i - 1]) : "";
    const keys = [...pool.keys()].filter((k) => pool.get(k)!.length);
    // a group may only be put off while it can still be spread out in the rows left
    const most = Math.max(...keys.map((k) => pool.get(k)!.length));
    const urgent = keys.filter((k) => pool.get(k)!.length === most && most > Math.ceil((left - 1) / 2) && k !== prev);
    let ok = urgent.length ? urgent : keys.filter((k) => k !== prev);
    if (!ok.length) ok = keys; // nothing else left: the clash cannot be avoided
    const pick = random ? ok[Math.floor(Math.random() * ok.length)]
      : ok.sort((a, b) => pool.get(b)!.length - pool.get(a)!.length)[0];
    out.push(pool.get(pick)!.shift()!);
    left--;
  }
  return out;
}
