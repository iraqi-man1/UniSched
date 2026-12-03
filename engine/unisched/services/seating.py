"""Who sits next to whom.

A hall is rows of seats: the rows stand side by side, and each row runs from
the front to the back. Students are in groups: a stage, a specialty, or a
specialty of one stage ("analytics, second stage").

Two students of the same group never sit next to each other. Whether two of
the same specialty may sit next to each other when their stages differ is a
setting: allow, forbid, or auto (allowed only when the seats are not enough
otherwise). The general setting can be changed for one hall.
"""
from __future__ import annotations

import json
import random as _random

from .errors import ServiceError

RULES = ("allow", "forbid", "auto")
KEY = "seating_rules"
# mode: "seat" seats students one by one (groups mix inside a row); "row" gives every row one group
MODES = ("seat", "row")
DEFAULTS = {"mix": "auto", "side": True, "front": True, "same_stage": False, "mode": "seat"}


# ---- settings --------------------------------------------------------------------------
def rules(ctx) -> dict:
    raw = ctx.db.scalar("SELECT value FROM kv WHERE key = ?", (KEY,))
    try:
        r = json.loads(raw) if raw else {}
    except ValueError:
        r = {}
    out = dict(DEFAULTS)
    out.update({k: r[k] for k in DEFAULTS if k in r})
    if out["mix"] not in RULES:
        out["mix"] = DEFAULTS["mix"]
    if out["mode"] not in MODES:
        out["mode"] = DEFAULTS["mode"]
    return out


def set_rules(ctx, data: dict) -> dict:
    r = rules(ctx)
    for k in DEFAULTS:
        if k in data:
            r[k] = data[k] if k in ("mix", "mode") else bool(data[k])
    if r["mode"] not in MODES:
        raise ServiceError("bad_value", "mode")
    if r["mix"] not in RULES:
        raise ServiceError("bad_mix", "Unknown setting")
    ctx.db.run("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
               (KEY, json.dumps(r)))
    return r


def rule_for(ctx, hall_value: str) -> str:
    """A hall's own setting, or the general one."""
    return hall_value if hall_value in RULES else rules(ctx)["mix"]


# ---- groups ----------------------------------------------------------------------------
def group(specialty: str = "", stage: str = "", subject: str = "") -> dict:
    g = {"specialty": " ".join(str(specialty or "").split())[:80], "stage": " ".join(str(stage or "").split())[:40]}
    if subject:  # the subject they sit (from the timetable), shown on the door cards
        g["subject"] = " ".join(str(subject).split())[:80]
    return g


def same(a: dict, b: dict) -> bool:
    return a["specialty"] == b["specialty"] and a["stage"] == b["stage"]


def name(g: dict | None) -> str:
    if not g:
        return ""
    return " — ".join(x for x in (g["specialty"], g["stage"]) if x)


def of_row(r: dict) -> dict | None:
    """The group a whole row of the hall's structure holds."""
    if r["kind"] == "empty" or not r.get("label"):
        return None
    if r["kind"] == "stage":
        return group("", r["label"])
    return group(r["label"], r.get("stage", ""))


def clash(a: dict | None, b: dict | None, mix: bool, same_stage: bool = False) -> bool:
    """May these two not sit next to each other?"""
    if not a or not b:
        return False
    if same(a, b):
        return True
    if a["specialty"] and a["specialty"] == b["specialty"]:
        # same specialty: only a clash when stages are the same, or mixing is not allowed
        return not (mix and a["stage"] and b["stage"] and a["stage"] != b["stage"])
    if same_stage and a["stage"] and a["stage"] == b["stage"]:
        return True
    return False


def load_seq(raw: str) -> list[dict | None] | None:
    """A row seated seat by seat (from the planner), or None for a row of one group."""
    if not raw:
        return None
    try:
        return [group(*x) if x else None for x in json.loads(raw)]
    except (ValueError, TypeError):
        return None


def dump_seq(seq: list[dict | None]) -> str:
    return json.dumps([([g["specialty"], g["stage"], g["subject"]] if g.get("subject") else [g["specialty"], g["stage"]])
                       if g else None for g in seq], ensure_ascii=False)


# ---- whole rows (the hall's own structure) ---------------------------------------------
def row_clashes(rows: list[dict], mix: bool) -> int:
    gs = [of_row(r) for r in rows]
    return sum(1 for i in range(1, len(gs)) if clash(gs[i - 1], gs[i], mix))


def arrange_rows(rows: list[dict], mix: bool, rnd: _random.Random | None = None) -> list[dict]:
    """The same rows in an order where neighbours do not clash, when that can be done."""
    best, score = rows, row_clashes(rows, mix)
    tries = 40 if rnd else 1
    for _ in range(tries):
        pool = [r for r in rows if of_row(r)]
        if rnd:
            rnd.shuffle(pool)
        out: list[dict] = []
        for r in rows:
            if not of_row(r):
                out.append(r)
                continue
            prev = of_row(out[-1]) if out else None
            ok = [p for p in pool if not clash(prev, of_row(p), mix)] or pool
            # the group with the most rows left goes first, so it can still be spread out
            count = {}
            for p in pool:
                count[name(of_row(p))] = count.get(name(of_row(p)), 0) + 1
            pick = max(ok, key=lambda p: count[name(of_row(p))])
            pool.remove(pick)
            out.append(pick)
        s = row_clashes(out, mix)
        if s < score or best is rows:
            best, score = out, s
        if not s:
            break
    return best


def mixes(rule: str, rows: list[dict]) -> bool:
    """Is mixing stages of one specialty in effect for these rows?"""
    if rule == "allow":
        return True
    if rule == "forbid":
        return False
    return row_clashes(arrange_rows(rows, False), False) > 0


# ---- seat by seat ----------------------------------------------------------------------
def fill(shape: list[int], quota: dict[int, int], groups: list[dict], mix: bool, opts: dict,
         rnd: _random.Random | None = None, grid: list[list[int | None]] | None = None) -> list[list[int | None]]:
    """Seat students in one hall. shape: seats per row (0 = an empty row, a gap).
    quota: group index -> students to seat here (taken from it as they sit).
    grid: seats already taken, kept. Returns per row, per seat (front to back), the group index or None."""
    grid = grid or [[None] * n for n in shape]
    side, front, same_stage = opts.get("side", True), opts.get("front", True), opts.get("same_stage", False)

    def bad(gi, r, s):
        g = groups[gi]
        near = []
        if front and s > 0:
            near.append(grid[r][s - 1])
        if side and r > 0 and shape[r - 1] and s < shape[r - 1]:
            near.append(grid[r - 1][s])
        return any(n is not None and clash(g, groups[n], mix, same_stage) for n in near)

    def soft(gi, r, s):
        g = groups[gi]
        near = []
        if s > 0:
            near.append(grid[r][s - 1])
        if r > 0 and shape[r - 1] and s < shape[r - 1]:
            near.append(grid[r - 1][s])
        return any(n is not None and g["specialty"] and groups[n]["specialty"] == g["specialty"] for n in near)

    # fill a hall one row after another so the seats left over sit together at the back rows
    for r, n in enumerate(shape):
        for s in range(n):
            if grid[r][s] is not None:
                continue
            ok = [gi for gi, left in quota.items() if left > 0 and not bad(gi, r, s)]
            if not ok:
                continue
            most = max(quota[gi] for gi in ok)
            # mixing allowed is a last resort: a group with no same-department neighbour goes first
            # when it is not far behind (so no group is left over at the end)
            if mix:
                calm = [gi for gi in ok if not soft(gi, r, s) and quota[gi] * 2 >= most]
                if calm:
                    ok = calm
                    most = max(quota[gi] for gi in ok)
            top = [gi for gi in ok if quota[gi] == most]
            gi = rnd.choice(top) if rnd and len(top) > 1 else top[0]
            grid[r][s] = gi
            quota[gi] -= 1
    return grid


def fill_rows(shape: list[int], quota: dict[int, int], groups: list[dict], mix: bool, opts: dict,
              rnd: _random.Random | None = None, grid: list[list[int | None]] | None = None) -> list[list[int | None]]:
    """Seat students row by row: every row holds one group, and a row's neighbour (the row beside it)
    holds another. quota is taken from as students sit. A row that is begun is topped up with its group."""
    grid = grid or [[None] * n for n in shape]
    side, same_stage = opts.get("side", True), opts.get("same_stage", False)

    def group_of(r):
        return next((g for g in grid[r] if g is not None), None) if 0 <= r < len(grid) else None

    for r, n in enumerate(shape):
        if not n:
            continue
        g = group_of(r)
        if g is None:
            beside = [group_of(x) for x in (r - 1, r + 1) if 0 <= x < len(shape) and shape[x]] if side else []
            ok = [gi for gi, left in quota.items() if left > 0
                  and not any(b is not None and clash(groups[gi], groups[b], mix, same_stage) for b in beside)]
            if not ok:
                continue
            if mix:  # mixing allowed is a last resort: another department beside goes first when it is not far behind
                most = max(quota[gi] for gi in ok)
                calm = [gi for gi in ok if quota[gi] * 2 >= most and not any(
                    b is not None and groups[b]["specialty"] and groups[b]["specialty"] == groups[gi]["specialty"] for b in beside)]
                ok = calm or ok
            most = max(quota[gi] for gi in ok)
            top = [gi for gi in ok if quota[gi] == most]
            g = rnd.choice(top) if rnd and len(top) > 1 else top[0]
        for s in range(n):
            if quota.get(g, 0) <= 0:
                break
            if grid[r][s] is None:
                grid[r][s] = g
                quota[g] -= 1
    return grid


def grid_clashes(shape, grid, groups, mix, opts) -> int:
    n = 0
    for r, row in enumerate(grid):
        for s, gi in enumerate(row):
            if gi is None:
                continue
            if opts.get("front", True) and s > 0 and clash(groups[gi], groups[row[s - 1]] if row[s - 1] is not None else None, mix, opts.get("same_stage")):
                n += 1
            if opts.get("side", True) and r > 0 and s < len(grid[r - 1]) and grid[r - 1][s] is not None \
                    and clash(groups[gi], groups[grid[r - 1][s]], mix, opts.get("same_stage")):
                n += 1
    return n
