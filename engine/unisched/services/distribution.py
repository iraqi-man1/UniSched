"""Who invigilates which hall.

Rules the engine guarantees whatever the UI sends:
- an exempt person is never assigned;
- a ground-floor-only person (e.g. pregnant) is only put in a hall on floor 0;
- a person is in one hall at most;
- a hall never gets more invigilators than it needs.
"""
from __future__ import annotations

import random

from .errors import ServiceError

ROLE_ORDER = ("teacher", "employee", "rapporteur", "head")


def _hall(ctx, hall_id: int) -> dict:
    h = ctx.db.one("SELECT id, name, proctors_needed, floor FROM halls WHERE id = ?", (hall_id,))
    if not h:
        raise ServiceError("not_found", "Hall not found", {"id": hall_id})
    return h


def _hall_labels(ctx, hall_id: int) -> set[str]:
    return {r["label"].strip().lower() for r in ctx.db.all(
        "SELECT label FROM hall_rows WHERE hall_id = ? AND kind IN ('subject','specialty') AND label <> ''", (hall_id,))}


def summary(ctx) -> dict:
    needed = ctx.db.scalar("SELECT COALESCE(SUM(proctors_needed),0) FROM halls") or 0
    filled = ctx.db.scalar("SELECT COUNT(*) FROM assignments") or 0
    available = ctx.db.scalar("SELECT COUNT(*) FROM staff WHERE exempt = 0") or 0
    free = ctx.db.scalar(
        "SELECT COUNT(*) FROM staff s WHERE s.exempt = 0 AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.staff_id = s.id)") or 0
    incomplete = ctx.db.scalar(
        """SELECT COUNT(*) FROM halls h WHERE h.proctors_needed >
           (SELECT COUNT(*) FROM assignments a WHERE a.hall_id = h.id)""") or 0
    return {"needed": needed, "filled": filled, "open": needed - filled, "available": available,
            "free": free, "incomplete_halls": incomplete, "shortfall": max(0, (needed - filled) - free)}


def candidates(ctx, hall_id: int | None = None, query: str = "") -> list[dict]:
    """Every non-exempt person, with where they are now. Exempt people never appear."""
    labels = _hall_labels(ctx, hall_id) if hall_id else set()
    floor = ctx.db.scalar("SELECT floor FROM halls WHERE id = ?", (hall_id,)) if hall_id else None
    sql = """SELECT s.id, s.name, s.role, s.specialty, s.ground_only, a.hall_id, h.name AS hall_name, a.slot
             FROM staff s LEFT JOIN assignments a ON a.staff_id = s.id
             LEFT JOIN halls h ON h.id = a.hall_id WHERE s.exempt = 0"""
    args: list = []
    if query:
        sql += " AND (s.name LIKE ? OR s.specialty LIKE ?)"
        args += [f"%{query.strip()}%"] * 2
    sql += " ORDER BY (a.id IS NOT NULL), s.name COLLATE NOCASE"
    rows = ctx.db.all(sql, args)
    for r in rows:
        r["own_specialty"] = bool(r["specialty"]) and r["specialty"].strip().lower() in labels
        r["ground_only"] = bool(r["ground_only"])
        # upstairs halls: ground-floor-only people are listed but cannot be picked
        r["floor_blocked"] = r["ground_only"] and floor not in (None, 0)
    return rows


def assign(ctx, hall_id: int, staff_id: int, slot: int | None = None, move: bool = False) -> dict:
    """Put a person in a hall. With move=True a person already elsewhere is moved here."""
    h = _hall(ctx, hall_id)
    s = ctx.db.one("SELECT id, name, exempt, ground_only FROM staff WHERE id = ?", (staff_id,))
    if not s:
        raise ServiceError("not_found", "Staff member not found", {"id": staff_id})
    if s["exempt"]:
        raise ServiceError("exempt", "This person is exempt", {"name": s["name"]})
    if s["ground_only"] and h["floor"] != 0:
        raise ServiceError("ground_only", "This person can only be on the ground floor",
                           {"name": s["name"], "hall": h["name"]})
    current = ctx.db.one(
        "SELECT a.hall_id, a.slot, h.name AS hall_name FROM assignments a JOIN halls h ON h.id = a.hall_id WHERE a.staff_id = ?",
        (staff_id,))
    if current and current["hall_id"] == hall_id:
        return {"ok": True, "slot": current["slot"], "moved_from": None}
    if current and not move:
        raise ServiceError("already_assigned", "Already in another hall",
                           {"name": s["name"], "hall": current["hall_name"], "hall_id": current["hall_id"]})
    taken = {r["slot"] for r in ctx.db.all("SELECT slot FROM assignments WHERE hall_id = ?", (hall_id,))}
    if slot is None:
        slot = next((i for i in range(1, h["proctors_needed"] + 1) if i not in taken), None)
        if slot is None:
            raise ServiceError("hall_full", "This hall has all its invigilators", {"hall": h["name"]})
    elif not 1 <= slot <= h["proctors_needed"]:
        raise ServiceError("bad_slot", "No such place in this hall")
    with ctx.db.tx() as db:
        replaced = db.conn.execute(
            "SELECT staff_id FROM assignments WHERE hall_id = ? AND slot = ?", (hall_id, slot)).fetchone()
        if replaced:
            db.conn.execute("DELETE FROM assignments WHERE hall_id = ? AND slot = ?", (hall_id, slot))
        if current:
            db.conn.execute("DELETE FROM assignments WHERE staff_id = ?", (staff_id,))
            # swap: the replaced person takes the mover's old place, if the floor allows
            old_floor = db.conn.execute("SELECT floor FROM halls WHERE id = ?", (current["hall_id"],)).fetchone()[0]
            ground = replaced and db.conn.execute("SELECT ground_only FROM staff WHERE id = ?", (replaced[0],)).fetchone()[0]
            if replaced and not (ground and old_floor != 0):
                db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)",
                                (current["hall_id"], replaced[0], current["slot"]))
        db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)", (hall_id, staff_id, slot))
    ctx.db.log("assign", f"{s['name']} -> {h['name']}")
    return {"ok": True, "slot": slot, "moved_from": current["hall_name"] if current else None,
            "replaced": replaced[0] if replaced else None}


def unassign(ctx, staff_id: int) -> dict:
    row = ctx.db.one("SELECT hall_id, staff_id, slot FROM assignments WHERE staff_id = ?", (staff_id,))
    if not row:
        return {"ok": True, "previous": None}
    ctx.db.run("DELETE FROM assignments WHERE staff_id = ?", (staff_id,))
    ctx.db.log("unassign", str(staff_id))
    return {"ok": True, "previous": row}


def snapshot(ctx) -> list[dict]:
    return ctx.db.all("SELECT hall_id, staff_id, slot FROM assignments ORDER BY hall_id, slot")


def restore(ctx, assignments: list[dict]) -> dict:
    """Replace the whole distribution with a snapshot (used by undo)."""
    n = 0
    with ctx.db.tx() as db:
        db.conn.execute("DELETE FROM assignments")
        for a in assignments:
            ok = db.conn.execute(
                """SELECT 1 FROM halls h, staff s WHERE h.id = ? AND s.id = ? AND s.exempt = 0
                   AND NOT (s.ground_only = 1 AND h.floor <> 0)
                   AND ? BETWEEN 1 AND h.proctors_needed""", (a["hall_id"], a["staff_id"], a["slot"])).fetchone()
            if ok:
                db.conn.execute("INSERT OR IGNORE INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)",
                                (a["hall_id"], a["staff_id"], a["slot"]))
                n += 1
    return {"restored": n}


def clear(ctx, hall_ids: list[int] | None = None) -> dict:
    before = snapshot(ctx)
    if hall_ids:
        marks = ",".join("?" for _ in hall_ids)
        ctx.db.run(f"DELETE FROM assignments WHERE hall_id IN ({marks})", [int(i) for i in hall_ids])
    else:
        ctx.db.run("DELETE FROM assignments")
    ctx.db.log("distribution.clear", str(len(hall_ids or [])))
    return {"cleared": len(before) - len(snapshot(ctx)), "previous": before}


def auto(ctx, roles: list[str] | None = None, keep_existing: bool = True, shuffle: bool = True,
         avoid_own_specialty: bool = True, seed: int | None = None) -> dict:
    """Fill every open place from the free, non-exempt people.

    Role order: teachers first, then employees, rapporteurs, heads of department
    (only the roles the user ticked). Inside a role the order is shuffled so the
    load moves around between sessions. With avoid_own_specialty a person is not
    put in a hall that seats their own subject or specialty while someone else fits.
    Ground-floor-only people go to ground-floor places first and never upstairs.
    """
    roles = [r for r in (roles or list(ROLE_ORDER)) if r in ROLE_ORDER]
    before = snapshot(ctx)
    rng = random.Random(seed)
    with ctx.db.tx() as db:
        if not keep_existing:
            db.conn.execute("DELETE FROM assignments")
        pool: list[dict] = []
        if roles:
            marks = ",".join("?" for _ in roles)
            pool = [dict(r) for r in db.conn.execute(
                f"""SELECT s.id, s.name, s.role, s.specialty, s.ground_only FROM staff s
                    WHERE s.exempt = 0 AND s.role IN ({marks})
                    AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.staff_id = s.id)
                    ORDER BY s.name""", roles).fetchall()]
        groups = []
        for role in ROLE_ORDER:
            g = [p for p in pool if p["role"] == role]
            if shuffle:
                rng.shuffle(g)
            groups.extend(g)
        pool = groups

        halls = [dict(r) for r in db.conn.execute("SELECT id, name, proctors_needed, floor FROM halls ORDER BY position, id")]
        floor_of = {h["id"]: h["floor"] for h in halls}
        open_slots: list[tuple[int, int]] = []
        for h in halls:
            taken = {r[0] for r in db.conn.execute("SELECT slot FROM assignments WHERE hall_id = ?", (h["id"],))}
            open_slots += [(h["id"], i) for i in range(1, h["proctors_needed"] + 1) if i not in taken]
        # interleave by slot number so every hall gets its first invigilator before any gets a second
        order = [h["id"] for h in halls]
        open_slots.sort(key=lambda x: (x[1], order.index(x[0])))
        # ground-floor-only people: place them first, in ground-floor slots only
        ground_people = [p for p in pool if p["ground_only"]]
        pool = [p for p in pool if not p["ground_only"]]
        rest_slots = []
        for slot_ in open_slots:
            if ground_people and floor_of[slot_[0]] == 0:
                person = ground_people.pop(0)
                db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)",
                                (slot_[0], person["id"], slot_[1]))
            else:
                rest_slots.append(slot_)
        filled_ground = len(open_slots) - len(rest_slots)
        open_slots = rest_slots

        labels = {h["id"]: set() for h in halls}
        if avoid_own_specialty:
            for r in db.conn.execute("SELECT hall_id, label FROM hall_rows WHERE kind IN ('subject','specialty') AND label <> ''"):
                labels[r[0]].add(r[1].strip().lower())

        filled = filled_ground
        for hall_id, slot in open_slots:
            if not pool:
                break
            pick = 0
            if avoid_own_specialty and labels.get(hall_id):
                pick = next((i for i, p in enumerate(pool)
                             if not p["specialty"] or p["specialty"].strip().lower() not in labels[hall_id]), 0)
            person = pool.pop(pick)
            db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)", (hall_id, person["id"], slot))
            filled += 1
    ctx.db.log("distribution.auto", f"{filled}")
    s = summary(ctx)
    return {"filled": filled, "summary": s, "previous": before}
