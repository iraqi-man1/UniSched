"""The students and the seating planner.

The students list holds each department's stages and how many students each
stage has. The planner takes the groups sitting an exam on a day, the shifts of
that day (from–to hours) and the halls, and works out who sits where:

1. every group goes to a shift, whole where the seats allow (or to the shift
   it was pinned to);
2. in each shift the students fill as few halls as they need, in the halls'
   order, seat by seat so no two of a group sit side by side or one behind the
   other (and, by the settings, no two of a specialty or of a stage);
3. students without a seat are reported, never dropped silently.

Applying the plan makes (or reuses) a session for each shift, on that day at
those hours, using just the halls it needs, each seated its own way.
"""
from __future__ import annotations

import math
import random as _random

from . import seating, sessions, timetable
from .errors import ServiceError


# ---- the students list -----------------------------------------------------------------
def cohorts(ctx) -> list[dict]:
    return ctx.db.all("SELECT id, department, stage, students FROM cohorts ORDER BY position, id")


def save_cohorts(ctx, items: list[dict]) -> list[dict]:
    """Replace the whole list: [{department, stage, students}, ...] in order."""
    if not isinstance(items, list) or len(items) > 500:
        raise ServiceError("bad_value", "students")
    clean, seen = [], set()
    for it in items:
        g = seating.group(it.get("department", ""), it.get("stage", ""))
        if not g["specialty"] and not g["stage"]:
            continue
        try:
            n = int(it.get("students") or 0)
        except (TypeError, ValueError):
            raise ServiceError("bad_value", "students")
        if not 0 <= n <= 100000:
            raise ServiceError("bad_value", "students")
        key = (g["specialty"], g["stage"])
        if key in seen:
            raise ServiceError("duplicate_group", "This stage of this department is listed twice",
                               {"group": seating.name(g)})
        seen.add(key)
        clean.append((g["specialty"], g["stage"], n))
    with ctx.db.tx() as db:
        db.conn.execute("DELETE FROM cohorts")
        db.conn.executemany("INSERT INTO cohorts (department, stage, students, position) VALUES (?,?,?,?)",
                            [(*c, i) for i, c in enumerate(clean, 1)])
    ctx.db.log("students.save", str(sum(c[2] for c in clean)))
    return cohorts(ctx)


# ---- planning --------------------------------------------------------------------------
def _halls(ctx, hall_ids) -> list[dict]:
    """The halls to seat students in, in order, with their shape (seats per row)."""
    halls = ctx.db.all(f"""SELECT h.id, h.name, h.mix_stages, h.department, l.name AS location_name FROM halls h
                           LEFT JOIN locations l ON l.id = h.location_id WHERE {sessions.ON}
                           ORDER BY COALESCE(l.position, 1e9), h.position, h.id""")
    if hall_ids:
        want = {int(i) for i in hall_ids}
        halls = [h for h in halls if h["id"] in want]
    for h in halls:
        rows = ctx.db.all("SELECT kind, seats FROM hall_rows WHERE hall_id = ? ORDER BY idx", (h["id"],))
        h["shape"] = [0 if r["kind"] == "empty" else r["seats"] for r in rows]
        h["capacity"] = sum(h["shape"])
    return [h for h in halls if h["capacity"]]


def _clean_groups(groups) -> list[dict]:
    if not isinstance(groups, list) or not groups:
        raise ServiceError("no_students", "Add the students first")
    out = []
    for g in groups:
        x = seating.group(g.get("department", g.get("specialty", "")), g.get("stage", ""), g.get("subject", ""))
        try:
            n = int(g.get("students") or 0)
        except (TypeError, ValueError):
            raise ServiceError("bad_value", "students")
        if n <= 0 or not (x["specialty"] or x["stage"]):
            continue
        shift = g.get("shift")
        out.append({**x, "name": seating.name(x), "students": n,
                    "shift": int(shift) if shift not in (None, "", -1) else None})
    if not out:
        raise ServiceError("no_students", "Add the students first")
    return out


def _clean_shifts(shifts) -> list[dict]:
    if not isinstance(shifts, list) or not 1 <= len(shifts) <= 8:
        raise ServiceError("bad_shifts", "Between 1 and 8 shifts")
    out = []
    for s in shifts:
        a, b = (s.get("start_time") or "").strip(), (s.get("end_time") or "").strip()
        sessions._check(None, None, a, b)
        out.append({"start_time": a, "end_time": b})
    starts = [s["start_time"] for s in out if s["start_time"]]
    if len(set(starts)) != len(starts):
        raise ServiceError("bad_shifts", "Two shifts start at the same time")
    return out


def _to_shifts(groups, n_shifts, cap, opts) -> tuple[list[dict[int, int]], dict[int, int]]:
    """Which students of which group sit in which shift. A group stays whole where it fits."""
    apart = opts["side"] or (opts["front"] and opts.get("mode") != "row")
    lim = math.ceil(cap / 2) if apart else cap
    strict = opts["mix"] == "forbid"

    def cls(g):  # students of one class may not sit together, so one shift holds at most half its seats of them
        return g["specialty"] if strict and g["specialty"] else g["name"]

    parts: list[dict[int, int]] = [{} for _ in range(n_shifts)]
    load = [0] * n_shifts
    cload: list[dict[str, int]] = [{} for _ in range(n_shifts)]
    left: dict[int, int] = {}

    def put(s, gi, n):
        parts[s][gi] = parts[s].get(gi, 0) + n
        load[s] += n
        cload[s][cls(groups[gi])] = cload[s].get(cls(groups[gi]), 0) + n

    def room(s, gi):
        return max(0, min(cap - load[s], lim - cload[s].get(cls(groups[gi]), 0)))

    order = sorted(range(len(groups)), key=lambda i: (groups[i]["shift"] is None, -groups[i]["students"]))
    for gi in order:
        g, n = groups[gi], groups[gi]["students"]
        if g["shift"] is not None and 0 <= g["shift"] < n_shifts:
            put(g["shift"], gi, n)
            continue
        fits = [s for s in range(n_shifts) if room(s, gi) >= n]
        if fits:
            put(max(fits, key=lambda s: (cap - load[s], -s)), gi, n)
            continue
        # too many for one shift: spread it, the emptiest shift first
        for s in sorted(range(n_shifts), key=lambda s: -room(s, gi)):
            k = min(n, room(s, gi))
            if k:
                put(s, gi, k)
                n -= k
        if n:
            # no room left anywhere: still give it to the emptiest shift (it shows as without a seat)
            put(min(range(n_shifts), key=lambda s: load[s]), gi, n)
    return parts, left


def _quotas(counts: dict[int, int], halls: list[dict]) -> list[dict[int, int]]:
    """Split each group over the halls in proportion to their seats."""
    total = sum(h["capacity"] for h in halls) or 1
    out = [dict.fromkeys(counts, 0) for _ in halls]
    for gi, n in counts.items():
        exact = [n * h["capacity"] / total for h in halls]
        base = [int(x) for x in exact]
        rest = n - sum(base)
        for i in sorted(range(len(halls)), key=lambda i: -(exact[i] - base[i]))[:rest]:
            base[i] += 1
        for i, b in enumerate(base):
            out[i][gi] = b
    return out


def _seat(halls, counts, groups, mixflags, opts, rnd):
    if opts.get("mode") == "row":
        # row by row: halls fill one after another, each row with one group
        left = dict(counts)
        grids = [seating.fill_rows(h["shape"], left, groups, mixflags[h["id"]], opts, rnd) for h in halls]
        return grids, left
    quotas = _quotas(counts, halls)
    grids, left = [], dict.fromkeys(counts, 0)
    for h, q in zip(halls, quotas):
        grids.append(seating.fill(h["shape"], q, groups, mixflags[h["id"]], opts, rnd))
        for gi, n in q.items():
            left[gi] += n
    # second pass: students that did not fit their share take any good seat left
    for h, g in zip(halls, grids):
        if not any(left.values()):
            break
        seating.fill(h["shape"], left, groups, mixflags[h["id"]], opts, rnd, grid=g)
    return grids, left


def _plan_shift(halls, counts, groups, rules, opts, rnd):
    """Seat one shift in as few halls (from the front of the list) as it needs."""
    total = sum(counts.values())
    if not total:
        return [], [], {}, {}

    def attempt(mixflags):
        k = 1
        while k < len(halls) and sum(h["capacity"] for h in halls[:k]) < total:
            k += 1
        best = None
        while k <= len(halls):
            grids, left = _seat(halls[:k], dict(counts), groups, mixflags, opts, rnd)
            best = (halls[:k], grids, left)
            if not any(left.values()):
                break
            k += 1
        return best

    mixflags = {h["id"]: rules[h["id"]] == "allow" for h in halls}
    used, grids, left = attempt(mixflags)
    if any(left.values()) and any(rules[h["id"]] == "auto" for h in halls):
        # the seats are not enough while keeping every specialty apart: let the "auto" halls mix stages
        mixflags = {h["id"]: rules[h["id"]] in ("allow", "auto") for h in halls}
        used, grids, left = attempt(mixflags)
    return used, grids, left, mixflags


def preview(ctx, groups: list, shifts: list, hall_ids: list | None = None, options: dict | None = None,
            hall_rules: dict | None = None, seed: int | None = None) -> dict:
    """Work out the seating without saving anything.
    options: side, front, same_stage (bools), mix (allow|forbid|auto), random (bool).
    hall_rules: {hall_id: allow|forbid|auto} for halls that differ from the general mix setting."""
    base = seating.rules(ctx)
    opts = {**base, **{k: v for k, v in (options or {}).items() if k in base}}
    if opts["mode"] not in seating.MODES:
        raise ServiceError("bad_value", "mode")
    if opts["mix"] not in seating.RULES:
        raise ServiceError("bad_mix", "Unknown setting")
    groups = _clean_groups(groups)
    shifts = _clean_shifts(shifts)
    halls = _halls(ctx, hall_ids)
    if not halls:
        raise ServiceError("no_halls", "No hall with seats is switched on")
    rules = {h["id"]: h["mix_stages"] if h["mix_stages"] in seating.RULES else opts["mix"] for h in halls}
    for k, v in (hall_rules or {}).items():
        if int(k) in rules and v in seating.RULES:
            rules[int(k)] = v
    rnd = _random.Random(seed) if (options or {}).get("random") and seed is not None else None
    cap = sum(h["capacity"] for h in halls)
    parts, _ = _to_shifts(groups, len(shifts), cap, opts)

    out_shifts, unplaced_total, clashes = [], 0, 0
    for s, counts in zip(shifts, parts):
        used, grids, left, mixflags = _plan_shift(_by_department(halls, counts, groups), counts, groups, rules, opts, rnd)
        hs = []
        for h, g in zip(used, grids):
            per = {}
            for row in g:
                for gi in row:
                    if gi is not None:
                        per[gi] = per.get(gi, 0) + 1
            if not per:
                continue
            # row by row, one behind the other in a row is the same group by design
            c = seating.grid_clashes(h["shape"], g, groups, mixflags[h["id"]],
                                     {**opts, "front": False} if opts["mode"] == "row" else opts)
            clashes += c
            hs.append({"id": h["id"], "name": h["name"], "location_name": h["location_name"], "grid": g,
                       "capacity": h["capacity"], "students": sum(per.values()),
                       "counts": {str(k): v for k, v in per.items()},
                       "rule": rules[h["id"]], "mixed": mixflags[h["id"]] and _mixes(g, groups), "clashes": c})
        unplaced = {str(k): v for k, v in left.items() if v}
        unplaced_total += sum(left.values())
        out_shifts.append({**s, "counts": {str(k): v for k, v in counts.items() if v}, "halls": hs,
                           "students": sum(counts.values()), "unplaced": unplaced})
    return {"groups": groups, "shifts": out_shifts, "options": opts, "seats": cap,
            "students": sum(g["students"] for g in groups), "unplaced": unplaced_total, "clashes": clashes,
            "halls": [{"id": h["id"], "name": h["name"], "location_name": h["location_name"],
                       "capacity": h["capacity"], "rule": rules[h["id"]]} for h in halls]}


def _by_department(halls, counts, groups):
    """A shift's halls in the order they are filled: halls of its departments first (the department
    with most students first), then halls for everyone, then other departments' halls."""
    size: dict[str, int] = {}
    for gi, n in counts.items():
        d = groups[gi]["specialty"]
        if n and d:
            size[d] = size.get(d, 0) + n
    rank = {d: i for i, d in enumerate(sorted(size, key=lambda d: -size[d]))}

    def key(h):
        d = h.get("department") or ""
        return (0, rank[d]) if d in rank else (1, 0) if not d else (2, 0)
    return sorted(halls, key=key)  # stable: the halls' own order within each part


def _mixes(grid, groups) -> bool:
    """Do students of one specialty but different stages sit next to each other here?"""
    for r, row in enumerate(grid):
        for s, gi in enumerate(row):
            if gi is None:
                continue
            for n in ((row[s - 1] if s else None), (grid[r - 1][s] if r and s < len(grid[r - 1]) else None)):
                if n is not None and n != gi and groups[n]["specialty"] and groups[n]["specialty"] == groups[gi]["specialty"]:
                    return True
    return False


def _period(start: str) -> str:
    return "evening" if start and start >= "12:00" else "morning"


def apply(ctx, day: str, groups: list, shifts: list, hall_ids: list | None = None, options: dict | None = None,
          hall_rules: dict | None = None, seed: int | None = None) -> dict:
    """Save the plan: a session per shift on `day` at its hours, using the halls it seats students in,
    each hall seated seat by seat for that session. A session already there at that hour is reused."""
    if not day:
        raise ServiceError("bad_value", "day")
    plan = preview(ctx, groups, shifts, hall_ids, options, hall_rules, seed)
    gs = plan["groups"]
    eid = sessions.current_exam_id(ctx)
    made, reused, ids = 0, 0, []
    for s in plan["shifts"]:
        if not s["halls"]:
            continue
        period = _period(s["start_time"])
        sid = ctx.db.scalar("SELECT id FROM sessions WHERE exam_id = ? AND day = ? AND period = ? AND start_time = ?",
                            (eid, day, period, s["start_time"]))
        hall_list = [h["id"] for h in s["halls"]]
        # the session's note names the subjects sat in it (from the timetable)
        subjects = list(dict.fromkeys(gs[int(gi)].get("subject", "") for gi in s["counts"]))
        note = " · ".join(x for x in subjects if x)[:200]
        if sid:
            sessions.update(ctx, sid, end_time=s["end_time"], hall_ids=hall_list, **({"note": note} if note else {}))
            reused += 1
        else:
            sid = sessions.create(ctx, day=day, period=period, start_time=s["start_time"], end_time=s["end_time"],
                                  hall_ids=hall_list, open=False, note=note)["id"]
            made += 1
        ids.append(sid)
        with ctx.db.tx() as db:
            db.conn.execute("DELETE FROM session_rows WHERE session_id = ?", (sid,))
            for h in s["halls"]:
                db.conn.executemany(
                    "INSERT INTO session_rows (session_id, hall_id, idx, kind, label, seats, stage, seq) VALUES (?,?,?,?,?,?,?,?)",
                    [(sid, h["id"], i, *_row(row, gs)) for i, row in enumerate(h["grid"], start=1)])
    ctx.db.log("planner.apply", f"{day}: {len(ids)}")
    if ids:
        sessions.switch(ctx, ids[0])
    return {**sessions.state(ctx), "planned": ids, "created": made, "reused": reused, "unplaced": plan["unplaced"]}


def _row(row, groups) -> tuple:
    """A planned row as a session row: kind, label, seats, stage, seq."""
    seq = [groups[gi] if gi is not None else None for gi in row]
    there = []
    for g in seq:
        if g and g not in there:
            there.append(g)
    n = sum(1 for g in seq if g)
    if not there:
        return ("empty", "", 0, "", "")
    if len(there) == 1:
        g = there[0]
        kind, label, stage = ("specialty", g["specialty"], g["stage"]) if g["specialty"] else ("stage", g["stage"], "")
        return (kind, label, n, stage, seating.dump_seq(seq))
    return ("mixed", short_label(there)[:80], n, "", seating.dump_seq(seq))


def short_label(there: list[dict]) -> str:
    """"تحليلات: الثانية/الثالثة · حاسبات: الثانية" for the groups in a row."""
    by: dict[str, list[str]] = {}
    for g in there:
        by.setdefault(g["specialty"], []).append(g["stage"])
    return " · ".join((f"{sp}: " if sp else "") + "/".join(x for x in st if x) if any(st) else sp
                      for sp, st in by.items())


# ---- from the timetable ----------------------------------------------------------------
def _from_timetable(ctx, day: str) -> tuple[list[dict], list[dict], list[dict]]:
    """The groups and shifts of a day of the timetable: one shift per sitting."""
    blocks = timetable.blocks(ctx, day)
    if not blocks:
        raise ServiceError("no_timetable", "No exams on this day in the timetable", {"day": day})
    groups = [{"department": e["department"], "stage": e["stage"], "subject": e["subject"], "students": e["students"], "shift": i}
              for i, b in enumerate(blocks) for e in b["exams"]]
    shifts = [{"start_time": b["start_time"], "end_time": b["end_time"]} for b in blocks]
    return groups, shifts, blocks


def preview_day(ctx, day: str, hall_ids: list | None = None, options: dict | None = None,
                hall_rules: dict | None = None, seed: int | None = None) -> dict:
    """Seat a day of the timetable: exams at overlapping hours share the halls, the others use them again."""
    groups, shifts, blocks = _from_timetable(ctx, day)
    plan = preview(ctx, groups, shifts, hall_ids, options, hall_rules, seed)
    return {**plan, "day": day, "blocks": blocks}


def apply_day(ctx, day: str, hall_ids: list | None = None, options: dict | None = None,
              hall_rules: dict | None = None, seed: int | None = None) -> dict:
    groups, shifts, _ = _from_timetable(ctx, day)
    return apply(ctx, day, groups, shifts, hall_ids, options, hall_rules, seed)
