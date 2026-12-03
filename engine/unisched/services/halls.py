"""Exam halls and their seating structure.

A hall is a stack of rows (front to back). Each row says who sits in it: a
stage (first, second…), a subject, or a specialty, plus its seat count.

With the invigilator rule on, a hall's invigilator count follows its number of
students ("from 61 students: 3"), unless that hall's count was set by hand.
A big hall can be split into sectors: each sector is a hall of its own (its
rows, its invigilators) that remembers the hall it came from, so they can be
merged back.
"""
from __future__ import annotations

import json

from . import seating, sessions
from .errors import ServiceError

KINDS = ("stage", "subject", "specialty", "empty")
MAX_ROWS = 40


def _rows(ctx, hall_id: int) -> list[dict]:
    """The hall's rows as the open session seats them."""
    rows = ctx.db.all(
        f"SELECT idx AS id, idx, kind, label, stage, seats, seq FROM {sessions.ROWS} r WHERE r.hall_id = ? ORDER BY idx", (hall_id,)
    )
    for r in rows:
        r["seq"] = seating.load_seq(r["seq"])
    return rows


def _base_rows(ctx, hall_id: int) -> list[dict]:
    """The hall's own rows, whatever a session does with them."""
    return ctx.db.all("SELECT idx AS id, idx, kind, label, stage, seats FROM hall_rows WHERE hall_id = ? ORDER BY idx",
                      (hall_id,))


def _proctors(ctx, hall_id: int) -> list[dict]:
    return ctx.db.all(
        """SELECT a.slot, a.head, s.id, s.name, s.role, s.specialty, s.ground_only FROM assignments a
           JOIN staff s ON s.id = a.staff_id WHERE a.hall_id = ? ORDER BY a.slot""",
        (hall_id,),
    )


def _full(ctx, hall: dict) -> dict:
    hall["active"] = bool(hall["active"])
    hall["location_active"] = bool(hall["location_active"])
    hall["proctors_auto"] = bool(hall["proctors_auto"])
    hall["in_session"] = bool(hall["in_session"])  # the open session uses it
    hall["live"] = hall["active"] and hall["location_active"] and hall["in_session"]  # takes part in the exam
    hall["rows"] = _rows(ctx, hall["id"])
    hall["proctors"] = _proctors(ctx, hall["id"])
    for p in hall["proctors"]:
        p["ground_only"] = bool(p["ground_only"])
        p["head"] = bool(p["head"])
    hall["seats"] = sum(r["seats"] for r in hall["rows"])
    hall["own_seating"] = sessions.has_own_rows(ctx, hall["id"])  # this session seats it its own way
    hall["mix_rule"] = seating.rule_for(ctx, hall["mix_stages"])  # allow | forbid | auto, after the general setting
    hall["mixed"] = seating.mixes(hall["mix_rule"], [r for r in hall["rows"] if r["kind"] != "mixed"])
    return hall


def _clean_rows(rows) -> list[dict]:
    if rows is None:
        return []
    if not isinstance(rows, list):
        raise ServiceError("bad_rows", "Rows must be a list")
    if len(rows) > MAX_ROWS:
        raise ServiceError("too_many_rows", f"At most {MAX_ROWS} rows", {"max": MAX_ROWS})
    out = []
    for r in rows:
        kind = r.get("kind", "stage")
        if kind not in KINDS:
            raise ServiceError("bad_row_kind", f"Unknown row kind {kind!r}")
        try:
            seats = int(r.get("seats", 0))
        except (TypeError, ValueError):
            raise ServiceError("bad_seats", "Seats must be a number")
        if not 0 <= seats <= 60:
            raise ServiceError("bad_seats", "Seats must be between 0 and 60")
        label = "" if kind == "empty" else " ".join(str(r.get("label", "")).split())
        stage = " ".join(str(r.get("stage") or "").split()) if kind in ("subject", "specialty") else ""
        out.append({"kind": kind, "label": label[:80], "stage": stage[:40], "seats": seats})
    return out


def _clean(data: dict, partial: bool = False) -> dict:
    d: dict = {}
    if "name" in data or not partial:
        name = " ".join(str(data.get("name", "")).split())
        if not name:
            raise ServiceError("name_required", "Hall name is required")
        d["name"] = name[:80]
    if "notes" in data:
        d["notes"] = str(data["notes"] or "").strip()
    if "floor" in data:
        try:
            f = int(data["floor"] or 0)
        except (TypeError, ValueError):
            raise ServiceError("bad_floor", "Floor must be a number")
        if not -3 <= f <= 30:
            raise ServiceError("bad_floor", "Floor must be between -3 and 30")
        d["floor"] = f
    if "location_id" in data:
        d["location_id"] = int(data["location_id"]) if data["location_id"] else None
    if "proctors_auto" in data:
        d["proctors_auto"] = 1 if data["proctors_auto"] else 0
    if "department" in data:  # a department's own hall ('' = for everyone)
        d["department"] = " ".join(str(data["department"] or "").split())[:80]
    if "mix_stages" in data:
        m = data["mix_stages"] or ""
        if m not in ("", *seating.RULES):
            raise ServiceError("bad_mix", "Unknown setting")
        d["mix_stages"] = m
    if "proctors_needed" in data:
        try:
            n = int(data["proctors_needed"])
        except (TypeError, ValueError):
            raise ServiceError("bad_proctors", "Invigilator count must be a number")
        if not 0 <= n <= 12:
            raise ServiceError("bad_proctors", "Invigilator count must be between 0 and 12")
        d["proctors_needed"] = n
    return d


HALL_SQL = f"""SELECT h.*, l.name AS location_name, COALESCE(l.active, 1) AS location_active,
           {sessions.IN_SESSION} AS in_session FROM halls h
               LEFT JOIN locations l ON l.id = h.location_id"""


def list_(ctx, location_id: int | None = None, live_only: bool = False) -> list[dict]:
    if location_id:
        halls = ctx.db.all(HALL_SQL + " WHERE h.location_id = ? ORDER BY h.position, h.id", (location_id,))
    else:
        halls = ctx.db.all(HALL_SQL + " ORDER BY COALESCE(l.position, 1e9), h.position, h.id")
    out = [_full(ctx, h) for h in halls]
    return [h for h in out if h["live"]] if live_only else out


def set_active(ctx, ids: list[int], active: bool) -> dict:
    """Put halls in or out of the exam. A hall taken out loses its invigilators
    (they become free for other halls); `previous` lets the UI undo that."""
    from . import distribution
    ids = [int(i) for i in ids]
    if not ids:
        return {"updated": 0, "freed": 0, "previous": []}
    before = distribution.snapshot(ctx)
    marks = ",".join("?" for _ in ids)
    with ctx.db.tx() as db:
        n = db.conn.execute(f"UPDATE halls SET active = ?, updated_at = datetime('now') WHERE id IN ({marks})",
                            [1 if active else 0, *ids]).rowcount
        freed = 0 if active else db.conn.execute(f"DELETE FROM assignments WHERE hall_id IN ({marks})", ids).rowcount
    names = [r["name"] for r in ctx.db.all(f"SELECT name FROM halls WHERE id IN ({marks})", ids)]
    ctx.db.log("hall.activate" if active else "hall.deactivate", "، ".join(names[:4]) + (" …" if len(names) > 4 else ""))
    return {"updated": n, "freed": freed, "previous": before if freed else []}


def get(ctx, id: int) -> dict:
    h = ctx.db.one(HALL_SQL + " WHERE h.id = ?", (id,))
    if not h:
        raise ServiceError("not_found", "Hall not found", {"id": id})
    return _full(ctx, h)


def _write_rows(db, hall_id: int, rows: list[dict]) -> None:
    db.conn.execute("DELETE FROM hall_rows WHERE hall_id = ?", (hall_id,))
    for i, r in enumerate(rows, start=1):
        db.conn.execute(
            "INSERT INTO hall_rows (hall_id, idx, kind, label, seats, stage) VALUES (?,?,?,?,?,?)",
            (hall_id, i, r["kind"], r["label"], r["seats"], r.get("stage", "")),
        )


def _trim_slots(db, hall_id: int, needed: int) -> int:
    cur = db.conn.execute("DELETE FROM assignments WHERE hall_id = ? AND slot > ?", (hall_id, needed))
    return cur.rowcount


def _enforce_floor(db, hall_id: int) -> int:
    """A hall that is not on the ground floor loses its ground-floor-only people."""
    cur = db.conn.execute(
        """DELETE FROM assignments WHERE hall_id = ? AND (SELECT floor FROM halls WHERE id = ?) <> 0
           AND staff_id IN (SELECT id FROM staff WHERE ground_only = 1)""", (hall_id, hall_id))
    return cur.rowcount


def create(ctx, data: dict) -> dict:
    d = _clean(data)
    d.setdefault("proctors_needed", 2)
    rows = _clean_rows(data.get("rows"))
    pos = (ctx.db.scalar("SELECT MAX(position) FROM halls") or 0) + 1
    with ctx.db.tx() as db:
        cols = ", ".join([*d, "position"])
        marks = ", ".join("?" for _ in range(len(d) + 1))
        cur = db.conn.execute(f"INSERT INTO halls ({cols}) VALUES ({marks})", [*d.values(), pos])
        hall_id = cur.lastrowid
        _write_rows(db, hall_id, rows)
        _follow_rule(ctx, db, [hall_id])
    ctx.db.log("hall.create", d["name"])
    return get(ctx, hall_id)


def create_many(ctx, count: int, prefix: str = "", proctors_needed: int = 2,
                rows: list | None = None, start: int | None = None, location_id: int | None = None,
                floor: int = 0) -> dict:
    """Add `count` halls at once, all with the same structure."""
    try:
        count = int(count)
    except (TypeError, ValueError):
        raise ServiceError("bad_count", "Count must be a number")
    if not 1 <= count <= 200:
        raise ServiceError("bad_count", "Between 1 and 200 halls at a time")
    prefix = (prefix or "").strip() or "قاعة"
    existing = ctx.db.scalar("SELECT COUNT(*) FROM halls") or 0
    first = int(start) if start else existing + 1
    ids = []
    for n in range(first, first + count):
        ids.append(create(ctx, {"name": f"{prefix} {n}", "proctors_needed": proctors_needed,
                                "rows": rows or [], "location_id": location_id, "floor": floor})["id"])
    return {"created": len(ids), "ids": ids}


def _write_session_rows(ctx, db, hall_id: int, rows: list[dict]) -> None:
    sid = sessions.current_id(ctx)
    db.conn.execute("DELETE FROM session_rows WHERE session_id = ? AND hall_id = ?", (sid, hall_id))
    db.conn.executemany("INSERT INTO session_rows (session_id, hall_id, idx, kind, label, seats, stage) VALUES (?,?,?,?,?,?,?)",
                        [(sid, hall_id, i, r["kind"], r["label"], r["seats"], r.get("stage", ""))
                         for i, r in enumerate(rows, start=1)])


def reset_seating(ctx, id: int) -> dict:
    """The open session seats this hall like the hall itself again."""
    get(ctx, id)
    ctx.db.run("DELETE FROM session_rows WHERE session_id = ? AND hall_id = ?", (sessions.current_id(ctx), int(id)))
    return get(ctx, id)


def update(ctx, id: int, data: dict) -> dict:
    """Edit a hall. Its rows go to the open session's own seating when that session has one."""
    get(ctx, id)
    own = sessions.has_own_rows(ctx, id)
    d = _clean(data, partial=True)
    rows = _clean_rows(data["rows"]) if "rows" in data else None
    with ctx.db.tx() as db:
        if d:
            sets = ", ".join(f"{k} = ?" for k in d)
            db.conn.execute(f"UPDATE halls SET {sets}, updated_at = datetime('now') WHERE id = ?", [*d.values(), id])
        if rows is not None:
            if own:
                _write_session_rows(ctx, db, id, rows)
            else:
                _write_rows(db, id, rows)
        if "proctors_needed" in d:
            _trim_slots(db, id, d["proctors_needed"])
        _follow_rule(ctx, db, [id])
        if "floor" in d:
            _enforce_floor(db, id)
    ctx.db.log("hall.update", str(id))
    return get(ctx, id)


def duplicate(ctx, id: int) -> dict:
    h = get(ctx, id)
    return create(ctx, {"name": f"{h['name']} (2)", "location_id": h["location_id"], "notes": h["notes"],
                        "floor": h["floor"], "mix_stages": h["mix_stages"], "department": h["department"],
                        "proctors_needed": h["proctors_needed"], "rows": _base_rows(ctx, id)})


def apply_structure(ctx, source_id: int, target_ids: list[int]) -> dict:
    """Copy one hall's rows and invigilator count onto other halls."""
    src = get(ctx, source_id)
    rows = _clean_rows(_base_rows(ctx, source_id))
    n = 0
    with ctx.db.tx() as db:
        for t in target_ids:
            t = int(t)
            if t == source_id or not db.conn.execute("SELECT 1 FROM halls WHERE id = ?", (t,)).fetchone():
                continue
            _write_rows(db, t, rows)
            db.conn.execute("UPDATE halls SET proctors_needed = ?, updated_at = datetime('now') WHERE id = ?",
                            (src["proctors_needed"], t))
            _trim_slots(db, t, src["proctors_needed"])
            _follow_rule(ctx, db, [t])
            n += 1
    ctx.db.log("hall.apply_structure", f"{source_id} -> {n}")
    return {"updated": n}


def reorder(ctx, ids: list[int]) -> dict:
    with ctx.db.tx() as db:
        for pos, i in enumerate(ids, start=1):
            db.conn.execute("UPDATE halls SET position = ? WHERE id = ?", (pos, int(i)))
    return {"ok": True}


def delete(ctx, ids: list[int]) -> dict:
    ids = [int(i) for i in ids]
    if not ids:
        return {"deleted": 0, "snapshot": []}
    snapshot = [get(ctx, i) for i in ids if ctx.db.scalar("SELECT 1 FROM halls WHERE id = ?", (i,))]
    marks = ",".join("?" for _ in ids)
    with ctx.db.tx() as db:
        db.conn.execute(f"DELETE FROM halls WHERE id IN ({marks})", ids)
    ctx.db.log("hall.delete", str(len(snapshot)))
    return {"deleted": len(snapshot), "snapshot": snapshot}


def restore(ctx, snapshot: list[dict]) -> dict:
    n = 0
    with ctx.db.tx() as db:
        for h in snapshot:
            if db.conn.execute("SELECT 1 FROM halls WHERE id = ?", (h["id"],)).fetchone():
                continue
            db.conn.execute(
                "INSERT INTO halls (id, name, location_id, floor, proctors_needed, notes, position, active, proctors_auto, group_id, group_name, mix_stages, department) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (h["id"], h["name"], h.get("location_id") if h.get("location_id") and db.conn.execute(
                    "SELECT 1 FROM locations WHERE id = ?", (h["location_id"],)).fetchone() else None,
                 h.get("floor", 0), h["proctors_needed"], h.get("notes", ""), h.get("position", 0),
                 1 if h.get("active", True) else 0, 1 if h.get("proctors_auto", True) else 0,
                 h.get("group_id"), h.get("group_name", ""), h.get("mix_stages", ""), h.get("department", "")),
            )
            _write_rows(db, h["id"], _clean_rows(h.get("rows", [])))
            for p in h.get("proctors", []):
                free = not db.conn.execute("SELECT 1 FROM assignments WHERE staff_id = ?", (p["id"],)).fetchone()
                ok = db.conn.execute("SELECT exempt, ground_only FROM staff WHERE id = ?", (p["id"],)).fetchone()
                if free and ok and not ok[0] and not (ok[1] and h.get("floor", 0) != 0):
                    db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)", (h["id"], p["id"], p["slot"]))
            n += 1
    return {"restored": n}


def suggestions(ctx) -> dict:
    """Labels already used, offered as quick picks in the structure editor."""
    out = {}
    for k in ("subject", "specialty"):
        out[k] = [r["label"] for r in ctx.db.all(
            "SELECT label, COUNT(*) c FROM hall_rows WHERE kind = ? AND label <> '' GROUP BY label ORDER BY c DESC LIMIT 30", (k,))]
    out["stage"] = [r["v"] for r in ctx.db.all(
        "SELECT v, COUNT(*) c FROM (SELECT label v FROM hall_rows WHERE kind = 'stage' UNION ALL SELECT stage v FROM hall_rows) "
        "WHERE v <> '' GROUP BY v ORDER BY c DESC LIMIT 30")]
    out["specialty"] = sorted(set(out["specialty"]) | {
        r["specialty"] for r in ctx.db.all("SELECT DISTINCT specialty FROM staff WHERE specialty <> ''")})
    return out


# ---- invigilators from the number of students ----------------------------------------
RULE_KEY = "proctor_rule"
RULE_DEFAULT = {"enabled": False, "tiers": [{"from": 1, "n": 2}, {"from": 61, "n": 3}, {"from": 101, "n": 4},
                                            {"from": 151, "n": 5}]}


def proctor_rule(ctx) -> dict:
    raw = ctx.db.scalar("SELECT value FROM kv WHERE key = ?", (RULE_KEY,))
    try:
        r = json.loads(raw) if raw else {}
    except ValueError:
        r = {}
    return {"enabled": bool(r.get("enabled", RULE_DEFAULT["enabled"])),
            "tiers": r.get("tiers") or [dict(t) for t in RULE_DEFAULT["tiers"]]}


def needed_for(rule: dict, seats: int) -> int | None:
    """Invigilators for a hall of `seats` students; None for a hall with no seats yet."""
    if seats <= 0 or not rule["tiers"]:
        return None
    n = rule["tiers"][0]["n"]
    for t in rule["tiers"]:
        if seats >= t["from"]:
            n = t["n"]
    return n


def _follow_rule(ctx, db, hall_ids=None) -> list[dict]:
    """Set the count of halls that follow the rule; returns the invigilators that lost their place."""
    rule = proctor_rule(ctx)
    if not rule["enabled"]:
        return []
    sql = """SELECT h.id, h.proctors_needed, COALESCE((SELECT SUM(seats) FROM hall_rows r WHERE r.hall_id = h.id), 0) AS seats
             FROM halls h WHERE h.proctors_auto = 1"""
    args: list = []
    if hall_ids is not None:
        if not hall_ids:
            return []
        sql += f" AND h.id IN ({','.join('?' for _ in hall_ids)})"
        args = [int(i) for i in hall_ids]
    freed: list[dict] = []
    for h in db.conn.execute(sql, args).fetchall():
        n = needed_for(rule, h["seats"])
        if n is None or n == h["proctors_needed"]:
            continue
        freed += [dict(x) for x in db.conn.execute(
            "SELECT hall_id, staff_id, slot, head FROM assignments WHERE hall_id = ? AND slot > ?", (h["id"], n))]
        db.conn.execute("UPDATE halls SET proctors_needed = ?, updated_at = datetime('now') WHERE id = ?", (n, h["id"]))
        _trim_slots(db, h["id"], n)
    return freed


def set_proctor_rule(ctx, enabled: bool | None = None, tiers: list | None = None, reset_manual: bool = False) -> dict:
    """Save the rule and apply it. reset_manual makes halls set by hand follow it again."""
    r = proctor_rule(ctx)
    if enabled is not None:
        r["enabled"] = bool(enabled)
    if tiers is not None:
        clean = {}
        for t in tiers:
            try:
                f, n = int(t["from"]), int(t["n"])
            except (KeyError, TypeError, ValueError):
                raise ServiceError("bad_rule", "Each step needs a number of students and of invigilators")
            if not 1 <= f <= 5000 or not 0 <= n <= 12:
                raise ServiceError("bad_rule", "Students from 1, invigilators 0 to 12")
            clean[f] = n
        if not clean:
            raise ServiceError("bad_rule", "Add at least one step")
        r["tiers"] = [{"from": f, "n": clean[f]} for f in sorted(clean)]
    before = {h["id"]: h["proctors_needed"] for h in ctx.db.all("SELECT id, proctors_needed FROM halls")}
    with ctx.db.tx() as db:
        db.conn.execute("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        (RULE_KEY, json.dumps(r)))
        if reset_manual:
            db.conn.execute("UPDATE halls SET proctors_auto = 1")
        freed = _follow_rule(ctx, db)
    after = {h["id"]: h["proctors_needed"] for h in ctx.db.all("SELECT id, proctors_needed FROM halls")}
    ctx.db.log("hall.proctor_rule", "on" if r["enabled"] else "off")
    return {"rule": r, "changed": sum(1 for i in after if after[i] != before.get(i)), "freed": len(freed),
            "previous": freed, "counts": before}


# ---- sectors ---------------------------------------------------------------------------
def split(ctx, id: int, sectors: list) -> dict:
    """Split a hall into sectors. sectors: [{"name": "القطاع أ", "rows": 4}, ...] in row order;
    their row counts add up to the hall's rows. The hall becomes the first sector."""
    h = get(ctx, int(id))
    if h["group_id"]:
        raise ServiceError("already_split", "This hall is already a sector", {"hall": h["name"]})
    if not isinstance(sectors, list) or not 2 <= len(sectors) <= 8:
        raise ServiceError("bad_sectors", "Between 2 and 8 sectors")
    counts, names = [], []
    for s in sectors:
        name = " ".join(str(s.get("name", "")).split())[:40]
        try:
            n = int(s.get("rows", 0))
        except (TypeError, ValueError):
            n = -1
        if not name or n < 1:
            raise ServiceError("bad_sectors", "Every sector needs a name and at least one row")
        counts.append(n)
        names.append(name)
    if len(set(names)) != len(names):
        raise ServiceError("bad_sectors", "Sector names must differ")
    rows = _clean_rows(_base_rows(ctx, h["id"]))
    if sum(counts) != len(rows):
        raise ServiceError("bad_sectors", "The sectors' rows must add up to the hall's rows", {"rows": len(rows)})
    chunks, i = [], 0
    for n in counts:
        chunks.append(rows[i:i + n])
        i += n
    total = sum(r["seats"] for r in rows) or 1
    base = h["name"]
    rule = proctor_rule(ctx)

    def needed(chunk):
        seats = sum(r["seats"] for r in chunk)
        if rule["enabled"] and h["proctors_auto"]:
            n = needed_for(rule, seats)
            if n is not None:
                return n
        return max(1, min(12, round(h["proctors_needed"] * seats / total))) if h["proctors_needed"] else 0

    ids = [h["id"]]
    with ctx.db.tx() as db:
        db.conn.execute("DELETE FROM session_rows WHERE hall_id = ?", (h["id"],))  # sessions seat it afresh
        db.conn.execute("""UPDATE halls SET name = ?, group_id = ?, group_name = ?, proctors_needed = ?,
                           updated_at = datetime('now') WHERE id = ?""",
                        (f"{base} — {names[0]}", h["id"], base, needed(chunks[0]), h["id"]))
        _write_rows(db, h["id"], chunks[0])
        _trim_slots(db, h["id"], needed(chunks[0]))
        for name, chunk in zip(names[1:], chunks[1:]):
            new = db.conn.execute(
                """INSERT INTO halls (name, location_id, floor, proctors_needed, notes, position, active,
                                      proctors_auto, group_id, group_name, mix_stages, department)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                (f"{base} — {name}", h["location_id"], h["floor"], needed(chunk), h["notes"], h["position"],
                 1 if h["active"] else 0, 1 if h["proctors_auto"] else 0, h["id"], base, h["mix_stages"], h["department"])).lastrowid
            _write_rows(db, new, chunk)
            ids.append(new)
        # sessions that pick their halls keep the whole hall: every sector
        db.conn.executemany("INSERT OR IGNORE INTO session_halls (session_id, hall_id) SELECT session_id, ? "
                            "FROM session_halls WHERE hall_id = ?", [(n, h["id"]) for n in ids[1:]])
    ctx.db.log("hall.split", f"{base}: {len(ids)}")
    return {"ids": ids, "halls": [get(ctx, i) for i in ids]}


def merge(ctx, id: int) -> dict:
    """Put a split hall back together: the first sector takes every row and the others are removed."""
    h = get(ctx, int(id))
    if not h["group_id"]:
        raise ServiceError("not_split", "This hall is not split into sectors")
    members = ctx.db.all("SELECT id FROM halls WHERE group_id = ? ORDER BY position, id", (h["group_id"],))
    first = next((m["id"] for m in members if m["id"] == h["group_id"]), members[0]["id"])
    order = [first] + [m["id"] for m in members if m["id"] != first]
    rows, needed = [], 0
    for i in order:
        g = get(ctx, i)
        rows += _clean_rows(_base_rows(ctx, i))
        needed += g["proctors_needed"]
    if len(rows) > MAX_ROWS:
        raise ServiceError("too_many_rows", f"At most {MAX_ROWS} rows", {"max": MAX_ROWS})
    others = order[1:]
    marks = ",".join("?" for _ in others)
    freed = ctx.db.scalar(f"SELECT COUNT(*) FROM assignments WHERE hall_id IN ({marks})", others) if others else 0
    with ctx.db.tx() as db:
        db.conn.execute(f"DELETE FROM session_rows WHERE hall_id IN ({','.join('?' for _ in order)})", order)
        db.conn.execute("""UPDATE halls SET name = ?, group_id = NULL, group_name = '', proctors_needed = ?,
                           updated_at = datetime('now') WHERE id = ?""", (h["group_name"] or h["name"], min(12, needed), first))
        _write_rows(db, first, rows)
        if others:
            db.conn.execute(f"DELETE FROM halls WHERE id IN ({marks})", others)
        _follow_rule(ctx, db, [first])
    ctx.db.log("hall.merge", h["group_name"])
    return {"hall": get(ctx, first), "removed": len(others), "freed": freed}
