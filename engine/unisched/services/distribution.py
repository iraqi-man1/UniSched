"""Who invigilates which hall.

Rules the engine guarantees whatever the UI sends:
- an exempt person is never assigned;
- a ground-floor-only person (stairs are hard for them) is only put in a hall on floor 0;
- a person is in one hall at most;
- a hall never gets more invigilators than it needs;
- only halls in the exam (the hall and its location switched on) are filled;
- with the "own department" rule on, nobody watches a hall that seats their own
  specialty or subject.

All of it works on the session being worked on (see sessions.py).
"""
from __future__ import annotations

import json
import random

from . import seating, sessions
from .errors import ServiceError

ROLE_ORDER = ("teacher", "employee", "rapporteur", "head")
RULE_DEFAULTS = {"strict_specialty": True}

# a hall takes part when it and its location (if any) are on, and the open session uses it
LIVE = sessions.LIVE
MAX_PROCTORS = 12  # as in the halls table


def _norm(text: str | None) -> str:
    t = (text or "").strip().lower()
    for a, b in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ة", "ه"), ("ى", "ي"), ("ـ", "")):
        t = t.replace(a, b)
    return " ".join(t.split())


def same_field(specialty: str | None, labels: set[str]) -> bool:
    """True when a person's specialty names one of a hall's subjects or specialties.

    Whole words are compared, so "التحليلات" matches "التحليلات المرضية" but
    "الطب" does not match "المختبرات الطبية".
    """
    sp = _norm(specialty)
    if not sp:
        return False
    words = set(sp.split())
    for label in labels:
        lw = set(label.split())
        if sp == label or (words and lw and (words <= lw or lw <= words)):
            return True
    return False


def rules(ctx) -> dict:
    raw = ctx.db.scalar("SELECT value FROM kv WHERE key = 'dist_rules'")
    r = dict(RULE_DEFAULTS)
    if raw:
        try:
            r.update({k: bool(v) for k, v in json.loads(raw).items() if k in RULE_DEFAULTS})
        except ValueError:
            pass
    return r


def set_rules(ctx, strict_specialty: bool | None = None) -> dict:
    """Save the rules. Turning the own-department rule on removes the assignments it forbids."""
    r = rules(ctx)
    before = snapshot(ctx)
    if strict_specialty is not None:
        r["strict_specialty"] = bool(strict_specialty)
    ctx.db.run("INSERT INTO kv (key, value) VALUES ('dist_rules', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
               (json.dumps(r),))
    removed = 0
    if r["strict_specialty"]:
        labels = _all_labels(ctx)
        bad = [a["staff_id"] for a in ctx.db.all(
            "SELECT a.staff_id, a.hall_id, s.specialty FROM assignments a JOIN staff s ON s.id = a.staff_id")
            if same_field(a["specialty"], labels.get(a["hall_id"], set()))]
        if bad:
            marks = ",".join("?" for _ in bad)
            ctx.db.run(f"DELETE FROM assignments WHERE staff_id IN ({marks})", bad)
            removed = len(bad)
    ctx.db.log("distribution.rule_on" if r["strict_specialty"] else "distribution.rule_off", "")
    return {"rules": r, "removed": removed, "previous": before if removed else []}


def _hall(ctx, hall_id: int) -> dict:
    h = ctx.db.one(f"SELECT h.id, h.name, h.proctors_needed, h.floor, ({LIVE}) AS live FROM halls h WHERE h.id = ?", (hall_id,))
    if not h:
        raise ServiceError("not_found", "Hall not found", {"id": hall_id})
    return h


def _labels_of(r) -> set[str]:
    """Subjects and specialties sitting in a row (a row seated seat by seat may hold several)."""
    if r["kind"] == "mixed":
        return {_norm(g["specialty"]) for g in seating.load_seq(r["seq"]) or [] if g and g["specialty"]}
    return {_norm(r["label"])}


_LABEL_SQL = f"SELECT hall_id, kind, label, seq FROM {sessions.ROWS} r WHERE kind IN ('subject','specialty','mixed') AND label <> ''"


def _hall_labels(ctx, hall_id: int) -> set[str]:
    out: set[str] = set()
    for r in ctx.db.all(_LABEL_SQL + " AND r.hall_id = ?", (hall_id,)):
        out |= _labels_of(r)
    return out


def _all_labels(ctx) -> dict[int, set[str]]:
    out: dict[int, set[str]] = {}
    for r in ctx.db.all(_LABEL_SQL):
        out.setdefault(r["hall_id"], set()).update(_labels_of(r))
    return out


def summary(ctx) -> dict:
    needed = ctx.db.scalar(f"SELECT COALESCE(SUM(h.proctors_needed),0) FROM halls h WHERE {LIVE}") or 0
    filled = ctx.db.scalar(f"SELECT COUNT(*) FROM assignments a JOIN halls h ON h.id = a.hall_id WHERE {LIVE}") or 0
    available = ctx.db.scalar("SELECT COUNT(*) FROM staff WHERE exempt = 0") or 0
    free = ctx.db.scalar(
        "SELECT COUNT(*) FROM staff s WHERE s.exempt = 0 AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.staff_id = s.id)") or 0
    incomplete = ctx.db.scalar(
        f"""SELECT COUNT(*) FROM halls h WHERE {LIVE} AND h.proctors_needed >
           (SELECT COUNT(*) FROM assignments a WHERE a.hall_id = h.id)""") or 0
    inactive = ctx.db.scalar(f"SELECT COUNT(*) FROM halls h WHERE NOT ({sessions.ON})") or 0
    outside = ctx.db.scalar(f"SELECT COUNT(*) FROM halls h WHERE {sessions.ON} AND NOT {sessions.IN_SESSION}") or 0
    return {"outside_session": outside, "halls_on": ctx.db.scalar(f"SELECT COUNT(*) FROM halls h WHERE {sessions.ON}") or 0,"needed": needed, "filled": filled, "open": needed - filled, "available": available,
            "free": free, "incomplete_halls": incomplete, "inactive_halls": inactive, "shortfall": max(0, (needed - filled) - free)}


def candidates(ctx, hall_id: int | None = None, query: str = "") -> list[dict]:
    """Every non-exempt person, with where they are now. Exempt people never appear."""
    labels = _hall_labels(ctx, hall_id) if hall_id else set()
    strict = rules(ctx)["strict_specialty"]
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
    duties = sessions.duty_counts(ctx)
    same_day = sessions.busy_same_day(ctx)
    clash = sessions.clashes(ctx)
    for r in rows:
        r["duties"] = duties.get(r["id"], 0)  # in this exam, this session included
        r["same_day"] = same_day.get(r["id"], 0)  # other sessions they already invigilate that day
        r["clash"] = clash.get(r["id"])  # hours of an overlapping session they are in: cannot be picked
        r["own_specialty"] = same_field(r["specialty"], labels)
        # with the own-department rule, these are listed but cannot be picked
        r["specialty_blocked"] = strict and r["own_specialty"]
        r["ground_only"] = bool(r["ground_only"])
        # upstairs halls: ground-floor-only people are listed but cannot be picked
        r["floor_blocked"] = r["ground_only"] and floor not in (None, 0)
    return rows


def assign(ctx, hall_id: int, staff_id: int, slot: int | None = None, move: bool = False,
           grow: bool = False) -> dict:
    """Put a person in a hall. With move=True a person already elsewhere is moved here.
    With grow=True a full hall gets one more place for them (its invigilator count goes up by one)."""
    h = _hall(ctx, hall_id)
    s = ctx.db.one("SELECT id, name, exempt, ground_only FROM staff WHERE id = ?", (staff_id,))
    if not s:
        raise ServiceError("not_found", "Staff member not found", {"id": staff_id})
    if s["exempt"]:
        raise ServiceError("exempt", "This person is exempt", {"name": s["name"]})
    if not h["live"]:
        raise ServiceError("hall_inactive", "This hall is not in the exam", {"hall": h["name"]})
    if rules(ctx)["strict_specialty"]:
        spec = ctx.db.scalar("SELECT specialty FROM staff WHERE id = ?", (staff_id,))
        if same_field(spec, _hall_labels(ctx, hall_id)):
            raise ServiceError("own_specialty", "This hall seats this person's own department",
                               {"name": s["name"], "hall": h["name"]})
    if s["ground_only"] and h["floor"] != 0:
        raise ServiceError("ground_only", "This person can only be on the ground floor",
                           {"name": s["name"], "hall": h["name"]})
    clash = sessions.clashes(ctx).get(staff_id)
    if clash:
        raise ServiceError("time_clash", "Already invigilating a session at the same time",
                           {"name": s["name"], "time": clash})
    current = ctx.db.one(
        "SELECT a.hall_id, a.slot, h.name AS hall_name FROM assignments a JOIN halls h ON h.id = a.hall_id WHERE a.staff_id = ?",
        (staff_id,))
    if current and current["hall_id"] == hall_id:
        return {"ok": True, "slot": current["slot"], "moved_from": None}
    if current and not move:
        raise ServiceError("already_assigned", "Already in another hall",
                           {"name": s["name"], "hall": current["hall_name"], "hall_id": current["hall_id"]})
    taken = {r["slot"] for r in ctx.db.all("SELECT slot FROM assignments WHERE hall_id = ?", (hall_id,))}
    grew_from = None
    if slot is None:
        slot = next((i for i in range(1, h["proctors_needed"] + 1) if i not in taken), None)
        if slot is None and grow and h["proctors_needed"] < MAX_PROCTORS:
            grew_from = h["proctors_needed"]
            slot = grew_from + 1
        if slot is None:
            raise ServiceError("hall_full", "This hall has all its invigilators", {"hall": h["name"]})
    elif not 1 <= slot <= h["proctors_needed"]:
        raise ServiceError("bad_slot", "No such place in this hall")
    with ctx.db.tx() as db:
        if grew_from is not None:
            db.conn.execute("UPDATE halls SET proctors_needed = ?, updated_at = datetime('now') WHERE id = ?",
                            (slot, hall_id))
        replaced = db.conn.execute(
            "SELECT staff_id FROM assignments WHERE hall_id = ? AND slot = ?", (hall_id, slot)).fetchone()
        if replaced:
            db.conn.execute("DELETE FROM assignments WHERE hall_id = ? AND slot = ?", (hall_id, slot))
        if current:
            db.conn.execute("DELETE FROM assignments WHERE staff_id = ?", (staff_id,))
            # swap: the replaced person takes the mover's old place, if the floor allows
            old_floor = db.conn.execute("SELECT floor FROM halls WHERE id = ?", (current["hall_id"],)).fetchone()[0]
            ground = replaced and db.conn.execute("SELECT ground_only FROM staff WHERE id = ?", (replaced[0],)).fetchone()[0]
            clash = replaced and rules(ctx)["strict_specialty"] and same_field(
                db.conn.execute("SELECT specialty FROM staff WHERE id = ?", (replaced[0],)).fetchone()[0],
                _hall_labels(ctx, current["hall_id"]))
            if replaced and not (ground and old_floor != 0) and not clash:
                db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)",
                                (current["hall_id"], replaced[0], current["slot"]))
        db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)", (hall_id, staff_id, slot))
    ctx.db.log("assign", f"{s['name']} -> {h['name']}")
    return {"ok": True, "slot": slot, "moved_from": current["hall_name"] if current else None,
            "replaced": replaced[0] if replaced else None, "grew_from": grew_from}


def unassign(ctx, staff_id: int) -> dict:
    row = ctx.db.one("SELECT hall_id, staff_id, slot FROM assignments WHERE staff_id = ?", (staff_id,))
    if not row:
        return {"ok": True, "previous": None}
    ctx.db.run("DELETE FROM assignments WHERE staff_id = ?", (staff_id,))
    ctx.db.log("unassign", str(staff_id))
    return {"ok": True, "previous": row}


def snapshot(ctx) -> list[dict]:
    return ctx.db.all("SELECT hall_id, staff_id, slot, head FROM assignments ORDER BY hall_id, slot")


def restore(ctx, assignments: list[dict]) -> dict:
    """Replace the whole distribution with a snapshot (used by undo)."""
    n = 0
    with ctx.db.tx() as db:
        db.conn.execute("DELETE FROM assignments")
        for a in assignments:
            ok = db.conn.execute(
                f"""SELECT 1 FROM halls h, staff s WHERE h.id = ? AND s.id = ? AND s.exempt = 0 AND {LIVE}
                   AND NOT (s.ground_only = 1 AND h.floor <> 0)
                   AND ? BETWEEN 1 AND h.proctors_needed""", (a["hall_id"], a["staff_id"], a["slot"])).fetchone()
            if ok:
                db.conn.execute("INSERT OR IGNORE INTO assignments (hall_id, staff_id, slot, head) VALUES (?,?,?,?)",
                                (a["hall_id"], a["staff_id"], a["slot"], 1 if a.get("head") else 0))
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
         avoid_own_specialty: bool = True, seed: int | None = None,
         location_ids: list[int] | None = None, fair: bool = True) -> dict:
    """Fill every open place in the exam's halls from the free, non-exempt people.

    - Only halls in the exam are filled; `location_ids` narrows it to some
      locations (0 stands for halls without a location). None means all.
    - Role order: teachers first, then employees, rapporteurs, heads of
      department (only the roles the user ticked), shuffled inside each role
      so the load moves around between sessions.
    - Own department: with the rule on, a person never goes to a hall that
      seats their specialty (the place stays open if nobody else fits);
      with it off, `avoid_own_specialty` still prefers someone else.
    - Ground-floor-only people go to ground-floor places first, never upstairs.
    - With keep_existing=False the chosen halls are emptied first.
    - fair: people with fewer duties so far in this exam come first, and nobody gets
      both sessions of a day while someone else is free.
    """
    roles = [r for r in (roles or list(ROLE_ORDER)) if r in ROLE_ORDER]
    strict = rules(ctx)["strict_specialty"]
    before = snapshot(ctx)
    rng = random.Random(seed)
    scope = None if location_ids is None else {int(i) for i in location_ids}
    with ctx.db.tx() as db:
        halls = [dict(r) for r in db.conn.execute(
            f"""SELECT h.id, h.name, h.proctors_needed, h.floor, h.location_id FROM halls h
                LEFT JOIN locations lo ON lo.id = h.location_id
                WHERE {LIVE} ORDER BY COALESCE(lo.position, 1e9), h.position, h.id""")]
        if scope is not None:
            halls = [h for h in halls if (h["location_id"] or 0) in scope]
        if not keep_existing and halls:
            marks = ",".join("?" for _ in halls)
            db.conn.execute(f"DELETE FROM assignments WHERE hall_id IN ({marks})", [h["id"] for h in halls])

        pool: list[dict] = []
        if roles:
            marks = ",".join("?" for _ in roles)
            pool = [dict(r) for r in db.conn.execute(
                f"""SELECT s.id, s.name, s.role, s.specialty, s.ground_only FROM staff s
                    WHERE s.exempt = 0 AND s.role IN ({marks})
                    AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.staff_id = s.id)
                    ORDER BY s.name""", roles).fetchall()]
        # fair share: inside each role, whoever has fewest sessions that day goes first, then whoever
        # has invigilated least in this exam; people repeat in a day only when there are not enough.
        # Someone in a session at the same hours is left out altogether.
        duties = sessions.duty_counts(ctx, exclude_current=True)
        same_day = sessions.busy_same_day(ctx)
        clash = sessions.clashes(ctx)
        pool = [p for p in pool if p["id"] not in clash]
        ordered = []
        for role in ROLE_ORDER:
            g = [p for p in pool if p["role"] == role]
            if shuffle:
                rng.shuffle(g)
            if fair:
                g.sort(key=lambda p: (same_day.get(p["id"], 0), duties.get(p["id"], 0)))  # stable: ties stay shuffled
            ordered.extend(g)

        floor_of = {h["id"]: h["floor"] for h in halls}
        labels = _all_labels(ctx)
        open_slots: list[tuple[int, int]] = []
        for h in halls:
            taken = {r[0] for r in db.conn.execute("SELECT slot FROM assignments WHERE hall_id = ?", (h["id"],))}
            open_slots += [(h["id"], i) for i in range(1, h["proctors_needed"] + 1) if i not in taken]
        # interleave by slot number so every hall gets its first invigilator before any gets a second
        order = [h["id"] for h in halls]
        open_slots.sort(key=lambda x: (x[1], order.index(x[0])))

        def fits(p, hall_id):
            return not same_field(p["specialty"], labels.get(hall_id, set()))

        def take(people, hall_id):
            """Index of the person to put in this hall, or None."""
            if not people:
                return None
            for i, p in enumerate(people):
                if fits(p, hall_id):
                    return i
            if strict:
                return None
            return 0  # nobody else fits: the rule is off, so a soft preference only

        filled = 0

        def put(hall_id, slot, person):
            nonlocal filled
            db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)",
                            (hall_id, person["id"], slot))
            filled += 1

        # ground-floor-only people first, in ground-floor places only
        ground = [p for p in ordered if p["ground_only"]]
        rest = [p for p in ordered if not p["ground_only"]]
        left: list[tuple[int, int]] = []
        for hall_id, slot in open_slots:
            if ground and floor_of[hall_id] == 0:
                i = take(ground, hall_id)
                if i is not None:
                    put(hall_id, slot, ground.pop(i))
                    continue
            left.append((hall_id, slot))

        unfilled = 0
        for hall_id, slot in left:
            if not rest:
                unfilled += 1
                continue
            i = take(rest, hall_id) if (avoid_own_specialty or strict) else 0
            if i is None:
                unfilled += 1
                continue
            put(hall_id, slot, rest.pop(i))
    ctx.db.log("distribution.auto", f"{filled}")
    return {"filled": filled, "unfilled": unfilled, "summary": summary(ctx), "previous": before}


# ---- hall head ---------------------------------------------------------------------
def set_head(ctx, hall_id: int, staff_id: int | None = None) -> dict:
    """Make one of a hall's invigilators its head (None: no head). Returns the previous head."""
    h = _hall(ctx, hall_id)
    prev = ctx.db.scalar("SELECT staff_id FROM assignments WHERE hall_id = ? AND head = 1", (h["id"],))
    if staff_id and not ctx.db.scalar("SELECT 1 FROM assignments WHERE hall_id = ? AND staff_id = ?", (h["id"], staff_id)):
        raise ServiceError("not_in_hall", "This person is not in this hall", {"hall": h["name"]})
    with ctx.db.tx() as db:
        db.conn.execute("UPDATE assignments SET head = 0 WHERE hall_id = ?", (h["id"],))
        if staff_id:
            db.conn.execute("UPDATE assignments SET head = 1 WHERE hall_id = ? AND staff_id = ?", (h["id"], staff_id))
    ctx.db.log("distribution.head", f"{h['name']}: {staff_id or '-'}")
    return {"ok": True, "previous": prev}


# ---- absent on the day, and the substitute -------------------------------------------------
def substitute(ctx, staff_id: int, substitute_id: int | None = None, note: str = "") -> dict:
    """Mark an invigilator absent in this session. With a substitute, they take the same place
    (and the head role, if it was theirs); without one the place is left open."""
    a = ctx.db.one("""SELECT a.id, a.hall_id, a.slot, a.head, h.name AS hall_name, s.name FROM assignments a
                      JOIN halls h ON h.id = a.hall_id JOIN staff s ON s.id = a.staff_id WHERE a.staff_id = ?""",
                   (staff_id,))
    if not a:
        raise ServiceError("not_assigned", "This person has no hall in this session")
    if substitute_id:
        sub = ctx.db.one("SELECT id, name, exempt, ground_only, specialty FROM staff WHERE id = ?", (substitute_id,))
        if not sub:
            raise ServiceError("not_found", "Staff member not found", {"id": substitute_id})
        if sub["exempt"]:
            raise ServiceError("exempt", "This person is exempt", {"name": sub["name"]})
        where = ctx.db.one("SELECT h.name FROM assignments x JOIN halls h ON h.id = x.hall_id WHERE x.staff_id = ?",
                           (substitute_id,))
        if where:
            raise ServiceError("already_assigned", "Already in another hall", {"name": sub["name"], "hall": where["name"]})
        clash = sessions.clashes(ctx).get(int(substitute_id))
        if clash:
            raise ServiceError("time_clash", "Already invigilating a session at the same time",
                               {"name": sub["name"], "time": clash})
        h = _hall(ctx, a["hall_id"])
        if sub["ground_only"] and h["floor"] != 0:
            raise ServiceError("ground_only", "This person can only be on the ground floor",
                               {"name": sub["name"], "hall": h["name"]})
        if rules(ctx)["strict_specialty"] and same_field(sub["specialty"], _hall_labels(ctx, a["hall_id"])):
            raise ServiceError("own_specialty", "This hall seats this person's own department",
                               {"name": sub["name"], "hall": h["name"]})
    sid = sessions.current_id(ctx)
    with ctx.db.tx() as db:
        ab = db.conn.execute(
            "INSERT INTO absences (session_id, staff_id, hall_id, slot, substitute_id, note) VALUES (?,?,?,?,?,?)",
            (sid, staff_id, a["hall_id"], a["slot"], substitute_id or None, str(note)[:200])).lastrowid
        if substitute_id:
            db.conn.execute("UPDATE assignments SET staff_id = ? WHERE id = ?", (substitute_id, a["id"]))
        else:
            db.conn.execute("DELETE FROM assignments WHERE id = ?", (a["id"],))
    ctx.db.log("distribution.absent", f"{a['name']} ({a['hall_name']})")
    return {"ok": True, "absence_id": ab, "hall": a["hall_name"]}


def unsubstitute(ctx, absence_id: int) -> dict:
    """Undo an absence: the person goes back to their place, the substitute leaves it."""
    ab = ctx.db.one("SELECT * FROM absences WHERE id = ?", (int(absence_id),))
    if not ab:
        raise ServiceError("not_found", "Absence not found", {"id": absence_id})
    if ab["session_id"] != sessions.current_id(ctx):
        raise ServiceError("other_session", "Open that session first")
    with ctx.db.tx() as db:
        if ab["substitute_id"]:
            db.conn.execute("DELETE FROM assignments WHERE staff_id = ? AND hall_id = ? AND slot = ?",
                            (ab["substitute_id"], ab["hall_id"], ab["slot"]))
        free = not db.conn.execute("SELECT 1 FROM assignments WHERE staff_id = ?", (ab["staff_id"],)).fetchone()
        place = not db.conn.execute("SELECT 1 FROM assignments WHERE hall_id = ? AND slot = ?",
                                    (ab["hall_id"], ab["slot"])).fetchone()
        if ab["hall_id"] and free and place:
            db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)",
                            (ab["hall_id"], ab["staff_id"], ab["slot"]))
        db.conn.execute("DELETE FROM absences WHERE id = ?", (ab["id"],))
    return {"ok": True}


def absences(ctx) -> list[dict]:
    """Absences of the session being worked on."""
    return ctx.db.all(
        """SELECT a.id, a.staff_id, s.name, a.hall_id, h.name AS hall_name, a.slot, a.substitute_id,
                  sub.name AS substitute_name, a.note, a.at
           FROM absences a JOIN staff s ON s.id = a.staff_id LEFT JOIN halls h ON h.id = a.hall_id
           LEFT JOIN staff sub ON sub.id = a.substitute_id WHERE a.session_id = ? ORDER BY a.id DESC""",
        (sessions.current_id(ctx),))
