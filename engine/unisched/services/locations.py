"""Places that hold halls: a building, a floor, "above the club"…"""
from __future__ import annotations

from . import sessions
from .errors import ServiceError


def _clean_name(name) -> str:
    n = " ".join(str(name or "").split())
    if not n:
        raise ServiceError("name_required", "Location name is required")
    return n[:80]


def list_(ctx) -> list[dict]:
    rows = ctx.db.all(
        f"""SELECT l.*,
                  (SELECT COUNT(*) FROM halls h WHERE h.location_id = l.id) AS halls,
                  (SELECT COUNT(*) FROM halls h WHERE h.location_id = l.id AND h.active = 1) AS active_halls,
                  (SELECT COALESCE(SUM(h.proctors_needed),0) FROM halls h WHERE h.location_id = l.id AND h.active = 1) AS needed,
                  (SELECT COUNT(*) FROM assignments a JOIN halls h ON h.id = a.hall_id WHERE h.location_id = l.id) AS filled,
                  (SELECT COALESCE(SUM(r.seats),0) FROM {sessions.ROWS} r JOIN halls h ON h.id = r.hall_id WHERE h.location_id = l.id) AS seats
           FROM locations l ORDER BY l.position, l.id""")
    for r in rows:
        r["active"] = bool(r["active"])
    return rows


def set_active(ctx, id: int, active: bool) -> dict:
    """Put a whole location in or out of the exam. Its halls keep their own
    switches; while the location is off none of them is used, and their
    invigilators are freed (`previous` lets the UI undo that)."""
    from . import distribution
    if not ctx.db.scalar("SELECT 1 FROM locations WHERE id = ?", (id,)):
        raise ServiceError("not_found", "Location not found")
    before = distribution.snapshot(ctx)
    with ctx.db.tx() as db:
        db.conn.execute("UPDATE locations SET active = ? WHERE id = ?", (1 if active else 0, id))
        freed = 0 if active else db.conn.execute(
            "DELETE FROM assignments WHERE hall_id IN (SELECT id FROM halls WHERE location_id = ?)", (id,)).rowcount
    ctx.db.log("location.activate" if active else "location.deactivate",
               ctx.db.scalar("SELECT name FROM locations WHERE id = ?", (id,)) or str(id))
    return {"location": next(l for l in list_(ctx) if l["id"] == id), "freed": freed,
            "previous": before if freed else []}


def create(ctx, name: str, notes: str = "") -> dict:
    n = _clean_name(name)
    if ctx.db.scalar("SELECT 1 FROM locations WHERE name = ? COLLATE NOCASE", (n,)):
        raise ServiceError("duplicate_name", "A location with this name exists", {"name": n})
    pos = (ctx.db.scalar("SELECT MAX(position) FROM locations") or 0) + 1
    new_id = ctx.db.run("INSERT INTO locations (name, notes, position) VALUES (?,?,?)", (n, notes.strip(), pos))
    ctx.db.log("location.create", n)
    return next(l for l in list_(ctx) if l["id"] == new_id)


def update(ctx, id: int, name: str | None = None, notes: str | None = None) -> dict:
    if not ctx.db.scalar("SELECT 1 FROM locations WHERE id = ?", (id,)):
        raise ServiceError("not_found", "Location not found")
    if name is not None:
        n = _clean_name(name)
        if ctx.db.scalar("SELECT 1 FROM locations WHERE name = ? COLLATE NOCASE AND id <> ?", (n, id)):
            raise ServiceError("duplicate_name", "A location with this name exists", {"name": n})
        ctx.db.run("UPDATE locations SET name = ? WHERE id = ?", (n, id))
    if notes is not None:
        ctx.db.run("UPDATE locations SET notes = ? WHERE id = ?", (notes.strip(), id))
    return next(l for l in list_(ctx) if l["id"] == id)


def delete(ctx, id: int, delete_halls: bool = False) -> dict:
    """Remove a location. Its halls stay (without a location) unless delete_halls."""
    loc = ctx.db.one("SELECT * FROM locations WHERE id = ?", (id,))
    if not loc:
        return {"deleted": 0}
    with ctx.db.tx() as db:
        n = 0
        if delete_halls:
            n = db.conn.execute("DELETE FROM halls WHERE location_id = ?", (id,)).rowcount
        db.conn.execute("DELETE FROM locations WHERE id = ?", (id,))
    ctx.db.log("location.delete", loc["name"])
    return {"deleted": 1, "halls_deleted": n, "snapshot": loc}


def move_halls(ctx, hall_ids: list[int], location_id: int | None) -> dict:
    if location_id and not ctx.db.scalar("SELECT 1 FROM locations WHERE id = ?", (location_id,)):
        raise ServiceError("not_found", "Location not found")
    ids = [int(i) for i in hall_ids]
    if not ids:
        return {"moved": 0}
    marks = ",".join("?" for _ in ids)
    ctx.db.run(f"UPDATE halls SET location_id = ? WHERE id IN ({marks})", [location_id, *ids])
    return {"moved": len(ids)}


def reorder(ctx, ids: list[int]) -> dict:
    with ctx.db.tx() as db:
        for pos, i in enumerate(ids, start=1):
            db.conn.execute("UPDATE locations SET position = ? WHERE id = ?", (pos, int(i)))
    return {"ok": True}
