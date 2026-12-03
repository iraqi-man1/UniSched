"""Exam halls and their seating structure.

A hall is a stack of rows (front to back). Each row says who sits in it: a
stage (first, second…), a subject, or a specialty, plus its seat count.
"""
from __future__ import annotations

from . import sessions
from .errors import ServiceError

KINDS = ("stage", "subject", "specialty", "empty")
MAX_ROWS = 40


def _rows(ctx, hall_id: int) -> list[dict]:
    return ctx.db.all(
        "SELECT id, idx, kind, label, seats FROM hall_rows WHERE hall_id = ? ORDER BY idx", (hall_id,)
    )


def _proctors(ctx, hall_id: int) -> list[dict]:
    return ctx.db.all(
        """SELECT a.slot, a.head, s.id, s.name, s.role, s.specialty, s.ground_only FROM assignments a
           JOIN staff s ON s.id = a.staff_id WHERE a.hall_id = ? ORDER BY a.slot""",
        (hall_id,),
    )


def _full(ctx, hall: dict) -> dict:
    hall["active"] = bool(hall["active"])
    hall["location_active"] = bool(hall["location_active"])
    hall["in_session"] = bool(hall["in_session"])  # the open session uses it
    hall["live"] = hall["active"] and hall["location_active"] and hall["in_session"]  # takes part in the exam
    hall["rows"] = _rows(ctx, hall["id"])
    hall["proctors"] = _proctors(ctx, hall["id"])
    for p in hall["proctors"]:
        p["ground_only"] = bool(p["ground_only"])
        p["head"] = bool(p["head"])
    hall["seats"] = sum(r["seats"] for r in hall["rows"])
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
        out.append({"kind": kind, "label": label[:80], "seats": seats})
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
            "INSERT INTO hall_rows (hall_id, idx, kind, label, seats) VALUES (?,?,?,?,?)",
            (hall_id, i, r["kind"], r["label"], r["seats"]),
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


def update(ctx, id: int, data: dict) -> dict:
    get(ctx, id)
    d = _clean(data, partial=True)
    rows = _clean_rows(data["rows"]) if "rows" in data else None
    with ctx.db.tx() as db:
        if d:
            sets = ", ".join(f"{k} = ?" for k in d)
            db.conn.execute(f"UPDATE halls SET {sets}, updated_at = datetime('now') WHERE id = ?", [*d.values(), id])
        if rows is not None:
            _write_rows(db, id, rows)
        if "proctors_needed" in d:
            _trim_slots(db, id, d["proctors_needed"])
        if "floor" in d:
            _enforce_floor(db, id)
    ctx.db.log("hall.update", str(id))
    return get(ctx, id)


def duplicate(ctx, id: int) -> dict:
    h = get(ctx, id)
    return create(ctx, {"name": f"{h['name']} (2)", "location_id": h["location_id"], "notes": h["notes"],
                        "floor": h["floor"],
                        "proctors_needed": h["proctors_needed"], "rows": h["rows"]})


def apply_structure(ctx, source_id: int, target_ids: list[int]) -> dict:
    """Copy one hall's rows and invigilator count onto other halls."""
    src = get(ctx, source_id)
    rows = _clean_rows(src["rows"])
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
                "INSERT INTO halls (id, name, location_id, floor, proctors_needed, notes, position, active) VALUES (?,?,?,?,?,?,?,?)",
                (h["id"], h["name"], h.get("location_id") if h.get("location_id") and db.conn.execute(
                    "SELECT 1 FROM locations WHERE id = ?", (h["location_id"],)).fetchone() else None,
                 h.get("floor", 0), h["proctors_needed"], h.get("notes", ""), h.get("position", 0),
                 1 if h.get("active", True) else 0),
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
    out["specialty"] = sorted(set(out["specialty"]) | {
        r["specialty"] for r in ctx.db.all("SELECT DISTINCT specialty FROM staff WHERE specialty <> ''")})
    return out
