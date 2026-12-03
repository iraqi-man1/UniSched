"""Exams (the archive) and their sessions: a day, morning or evening, and optionally
its hours. A morning or an evening can hold several sessions (09:00-10:30, 11:00-12:30…).

`assignments` always holds the distribution of the session being worked on, so
the distribution, halls and reports code reads one table. Every other session's
distribution sits in `session_assignments`; opening a session saves the current
one there and loads the other back (people who became exempt, halls switched
off and places that no longer exist are dropped on the way in).

Counting duties (fair distribution, statistics) reads both tables: the stored
sessions except the current one, plus the live `assignments`.
"""
from __future__ import annotations

import re
from datetime import date

from .errors import ServiceError

PERIODS = ("morning", "evening")
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
# a hall is switched on when it and its location (if any) are on
ON = """h.active = 1 AND (h.location_id IS NULL OR EXISTS
          (SELECT 1 FROM locations l WHERE l.id = h.location_id AND l.active = 1))"""
_CUR = "(SELECT CAST(value AS INTEGER) FROM kv WHERE key = 'current_session')"
# ...and is used by the session being worked on: a session lists its halls, or lists none and uses them all
IN_SESSION = f"""(NOT EXISTS (SELECT 1 FROM session_halls sh WHERE sh.session_id = {_CUR})
          OR EXISTS (SELECT 1 FROM session_halls sh WHERE sh.session_id = {_CUR} AND sh.hall_id = h.id))"""
LIVE = f"{ON} AND {IN_SESSION}"
# the rows of every hall as the open session seats them: its own seating of a hall, or the hall's
ROWS = f"""(SELECT hall_id, idx, kind, label, seats, stage, seq FROM session_rows WHERE session_id = {_CUR}
          UNION ALL
          SELECT hall_id, idx, kind, label, seats, stage, '' AS seq FROM hall_rows hr WHERE NOT EXISTS
            (SELECT 1 FROM session_rows sr WHERE sr.session_id = {_CUR} AND sr.hall_id = hr.hall_id))"""


def has_own_rows(ctx, hall_id: int) -> bool:
    """Does the open session seat this hall its own way?"""
    return bool(ctx.db.scalar("SELECT 1 FROM session_rows WHERE session_id = ? AND hall_id = ? LIMIT 1",
                              (current_id(ctx), hall_id)))
ORDER = "se.day = '', se.day, CASE se.period WHEN 'morning' THEN 0 ELSE 1 END, se.start_time = '', se.start_time, se.id"


def time12(t: str, lang: str = "ar") -> str:
    """ "13:05" -> "1:05 م" (or "1:05 PM") """
    if not t:
        return ""
    h, m = (int(x) for x in t.split(":"))
    pm = h >= 12
    suffix = ("م" if pm else "ص") if lang != "en" else ("PM" if pm else "AM")
    return f"{h % 12 or 12}:{m:02d} {suffix}"


# ---- current session -------------------------------------------------------------
def current_id(ctx) -> int:
    raw = ctx.db.scalar("SELECT value FROM kv WHERE key = 'current_session'")
    sid = int(raw) if raw and str(raw).isdigit() else None
    if sid and ctx.db.scalar("SELECT 1 FROM sessions WHERE id = ?", (sid,)):
        return sid
    sid = ctx.db.scalar(f"SELECT se.id FROM sessions se ORDER BY se.exam_id DESC, {ORDER} LIMIT 1")
    if not sid:
        eid = ctx.db.scalar("SELECT id FROM exams ORDER BY id DESC LIMIT 1") \
            or ctx.db.run("INSERT INTO exams (name) VALUES ('الامتحانات')")
        sid = ctx.db.run("INSERT INTO sessions (exam_id, day, period) VALUES (?, ?, 'morning')",
                         (eid, date.today().isoformat()))
    _set_current(ctx.db.conn, sid)
    return sid


def current_exam_id(ctx) -> int:
    return ctx.db.scalar("SELECT exam_id FROM sessions WHERE id = ?", (current_id(ctx),))


def _set_current(conn, sid: int) -> None:
    conn.execute("INSERT INTO kv (key, value) VALUES ('current_session', ?) "
                 "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (str(sid),))


def _stash(conn, sid: int) -> None:
    conn.execute("DELETE FROM session_assignments WHERE session_id = ?", (sid,))
    conn.execute("""INSERT INTO session_assignments (session_id, hall_id, staff_id, slot, head)
                    SELECT ?, hall_id, staff_id, slot, head FROM assignments""", (sid,))


def _load(conn, sid: int) -> None:
    conn.execute("DELETE FROM assignments")
    conn.execute(f"""INSERT OR IGNORE INTO assignments (hall_id, staff_id, slot, head)
                     SELECT sa.hall_id, sa.staff_id, sa.slot, sa.head FROM session_assignments sa
                     JOIN halls h ON h.id = sa.hall_id JOIN staff s ON s.id = sa.staff_id
                     WHERE sa.session_id = ? AND s.exempt = 0 AND {LIVE}
                       AND NOT (s.ground_only = 1 AND h.floor <> 0)
                       AND sa.slot BETWEEN 1 AND h.proctors_needed
                     ORDER BY sa.hall_id, sa.slot""", (sid,))


def switch(ctx, id: int) -> dict:
    """Open another session (of this exam or of an archived one)."""
    id = int(id)
    if not ctx.db.scalar("SELECT 1 FROM sessions WHERE id = ?", (id,)):
        raise ServiceError("not_found", "Session not found", {"id": id})
    cur = current_id(ctx)
    if id != cur:
        with ctx.db.tx() as db:
            _stash(db.conn, cur)
            _set_current(db.conn, id)  # first: loading keeps only the halls of the session being opened
            _load(db.conn, id)
        ctx.db.log("session.open", _label(ctx, id))
    return state(ctx)


# ---- reading -----------------------------------------------------------------------
def _label(ctx, sid: int) -> str:
    r = ctx.db.one("SELECT day, period, start_time, end_time FROM sessions WHERE id = ?", (sid,))
    return _text(r) if r else str(sid)


def _text(r) -> str:
    hours = f" {r['start_time']}-{r['end_time']}".rstrip("-") if r["start_time"] else ""
    return f"{r['day']} {r['period']}{hours}"


def _rows(ctx, exam_id: int) -> list[dict]:
    """Every duty of an exam: (session_id, hall_id, staff_id, slot, head), live session included."""
    cur = current_id(ctx)
    rows = ctx.db.all(
        """SELECT sa.session_id, sa.hall_id, sa.staff_id, sa.slot, sa.head FROM session_assignments sa
           JOIN sessions se ON se.id = sa.session_id WHERE se.exam_id = ? AND sa.session_id <> ?""",
        (exam_id, cur))
    if ctx.db.scalar("SELECT exam_id FROM sessions WHERE id = ?", (cur,)) == exam_id:
        rows += ctx.db.all("SELECT ? AS session_id, hall_id, staff_id, slot, head FROM assignments", (cur,))
    return rows


def _session(r: dict, cur: int, filled: int, absences: int, halls: list[int]) -> dict:
    return {"hall_ids": halls,"id": r["id"], "exam_id": r["exam_id"], "day": r["day"], "period": r["period"], "note": r["note"],
            "start_time": r["start_time"], "end_time": r["end_time"],
            "current": r["id"] == cur, "filled": filled, "absences": absences}


def list_(ctx, exam_id: int | None = None) -> list[dict]:
    cur = current_id(ctx)
    eid = int(exam_id) if exam_id else current_exam_id(ctx)
    filled: dict[int, int] = {}
    for r in _rows(ctx, eid):
        filled[r["session_id"]] = filled.get(r["session_id"], 0) + 1
    absent = {r["session_id"]: r["n"] for r in ctx.db.all(
        "SELECT session_id, COUNT(*) n FROM absences GROUP BY session_id")}
    halls: dict[int, list[int]] = {}
    for r in ctx.db.all("SELECT session_id, hall_id FROM session_halls ORDER BY hall_id"):
        halls.setdefault(r["session_id"], []).append(r["hall_id"])
    on = {r["id"]: r["proctors_needed"] for r in ctx.db.all(f"SELECT h.id, h.proctors_needed FROM halls h WHERE {ON}")}
    out = []
    for r in ctx.db.all(f"SELECT se.* FROM sessions se WHERE se.exam_id = ? ORDER BY {ORDER}", (eid,)):
        hs = halls.get(r["id"], [])
        x = _session(r, cur, filled.get(r["id"], 0), absent.get(r["id"], 0), hs)
        x["needed"] = sum(n for i, n in on.items() if not hs or i in hs)  # places in the halls it uses
        out.append(x)
    return out


def state(ctx) -> dict:
    cur = current_id(ctx)
    sessions = list_(ctx)
    exam = ctx.db.one("SELECT e.id, e.name, e.notes FROM exams e JOIN sessions se ON se.exam_id = e.id WHERE se.id = ?", (cur,))
    needed = ctx.db.scalar(f"SELECT COALESCE(SUM(h.proctors_needed), 0) FROM halls h WHERE {LIVE}") or 0
    return {"session": next(s for s in sessions if s["current"]), "sessions": sessions, "exam": exam,
            "needed": needed}


# ---- sessions ----------------------------------------------------------------------
def _check(day, period, start=None, end=None):
    if day is not None and day != "" and not _DAY.match(str(day)):
        raise ServiceError("bad_value", "day")
    if period is not None and period not in PERIODS:
        raise ServiceError("bad_value", "period")
    for t in (start, end):
        if t and not _TIME.match(str(t)):
            raise ServiceError("bad_time", "Times are written as 09:30", {"time": t})
    if start and end and end <= start:
        raise ServiceError("bad_time", "The session ends before it starts", {"time": end})


def _exists(ctx, exam_id, day, period, start, skip=0):
    """Two sessions of one exam may share a day and a period, not the same starting hour."""
    if day and ctx.db.scalar("SELECT 1 FROM sessions WHERE exam_id = ? AND day = ? AND period = ? "
                             "AND start_time = ? AND id <> ?", (exam_id, day, period, start or "", skip)):
        raise ServiceError("session_exists", "This session already exists",
                           {"day": day, "period": period, "start": start or ""})


def _set_halls(conn, sid: int, hall_ids) -> None:
    """The halls a session uses; none (or every hall that is on) means all of them."""
    conn.execute("DELETE FROM session_halls WHERE session_id = ?", (sid,))
    ids = {int(i) for i in hall_ids or []}
    on = {r[0] for r in conn.execute(f"SELECT h.id FROM halls h WHERE {ON}")}
    if ids & on and not on <= ids:
        conn.executemany("INSERT INTO session_halls (session_id, hall_id) VALUES (?, ?)",
                         [(sid, i) for i in sorted(ids & on)])


def create(ctx, day: str = "", period: str = "morning", note: str = "", exam_id: int | None = None,
           copy_from: int | None = None, open: bool = True, start_time: str = "", end_time: str = "",
           hall_ids: list[int] | None = None) -> dict:
    """A new session. copy_from starts it with another session's distribution (and its halls,
    unless hall_ids is given)."""
    start_time, end_time = (start_time or "").strip(), (end_time or "").strip()
    _check(day, period, start_time, end_time)
    eid = int(exam_id) if exam_id else current_exam_id(ctx)
    _exists(ctx, eid, day, period, start_time)
    cur = current_id(ctx)
    with ctx.db.tx() as db:
        sid = db.conn.execute("INSERT INTO sessions (exam_id, day, period, note, start_time, end_time) "
                              "VALUES (?,?,?,?,?,?)",
                              (eid, day or "", period, str(note)[:200], start_time, end_time)).lastrowid
        if copy_from:
            db.conn.execute("""INSERT INTO session_rows (session_id, hall_id, idx, kind, label, seats, stage, seq)
                               SELECT ?, hall_id, idx, kind, label, seats, stage, seq FROM session_rows WHERE session_id = ?""",
                            (sid, int(copy_from)))
        if hall_ids is not None:
            _set_halls(db.conn, sid, hall_ids)
        elif copy_from:
            db.conn.execute("INSERT INTO session_halls (session_id, hall_id) SELECT ?, hall_id FROM session_halls "
                            "WHERE session_id = ?", (sid, int(copy_from)))
        if copy_from:
            src = int(copy_from)
            if src == cur:
                _stash(db.conn, cur)
            db.conn.execute("""INSERT INTO session_assignments (session_id, hall_id, staff_id, slot, head)
                               SELECT ?, hall_id, staff_id, slot, head FROM session_assignments
                               WHERE session_id = ?""", (sid, src))
    ctx.db.log("session.create", _label(ctx, sid))
    if open:
        switch(ctx, sid)
    return {"id": sid, **state(ctx)}


def update(ctx, id: int, day: str | None = None, period: str | None = None, note: str | None = None,
           start_time: str | None = None, end_time: str | None = None, hall_ids: list[int] | None = None) -> dict:
    """Edit a session. hall_ids changes the halls it uses ([] = all); invigilators of a hall
    taken out of the open session are freed, and come back with `previous` for undo."""
    r = ctx.db.one("SELECT * FROM sessions WHERE id = ?", (int(id),))
    if not r:
        raise ServiceError("not_found", "Session not found", {"id": id})
    d, p = r["day"] if day is None else day, r["period"] if period is None else period
    a = r["start_time"] if start_time is None else start_time.strip()
    b = r["end_time"] if end_time is None else end_time.strip()
    _check(d, p, a, b)
    _exists(ctx, r["exam_id"], d, p, a, r["id"])
    previous: list[dict] = []
    with ctx.db.tx() as db:
        db.conn.execute("UPDATE sessions SET day = ?, period = ?, note = ?, start_time = ?, end_time = ? WHERE id = ?",
                        (d, p, r["note"] if note is None else str(note)[:200], a, b, r["id"]))
        if hall_ids is not None:
            _set_halls(db.conn, r["id"], hall_ids)
            if r["id"] == current_id(ctx):
                previous = [dict(x) for x in db.conn.execute(
                    f"""SELECT a.hall_id, a.staff_id, a.slot, a.head FROM assignments a JOIN halls h ON h.id = a.hall_id
                        WHERE NOT ({IN_SESSION})""").fetchall()]
                db.conn.execute(f"DELETE FROM assignments WHERE hall_id IN (SELECT h.id FROM halls h WHERE NOT ({IN_SESSION}))")
    if previous:
        return {**state(ctx), "freed": len(previous), "previous": previous}
    return state(ctx)


def delete(ctx, id: int) -> dict:
    id = int(id)
    r = ctx.db.one("SELECT * FROM sessions WHERE id = ?", (id,))
    if not r:
        raise ServiceError("not_found", "Session not found", {"id": id})
    others = ctx.db.all(f"SELECT se.id FROM sessions se WHERE se.exam_id = ? AND se.id <> ? ORDER BY {ORDER}",
                        (r["exam_id"], id))
    if not others:
        raise ServiceError("last_session", "An exam keeps at least one session")
    if id == current_id(ctx):
        switch(ctx, others[0]["id"])
    ctx.db.run("DELETE FROM sessions WHERE id = ?", (id,))
    ctx.db.log("session.delete", _text(r))
    return state(ctx)


# ---- exams (the archive) -------------------------------------------------------------
def exams(ctx) -> list[dict]:
    cur_exam = current_exam_id(ctx)
    out = []
    for e in ctx.db.all("SELECT * FROM exams ORDER BY id DESC"):
        days = ctx.db.one("SELECT MIN(NULLIF(day, '')) AS first, MAX(NULLIF(day, '')) AS last, COUNT(*) AS n "
                          "FROM sessions WHERE exam_id = ?", (e["id"],))
        rows = _rows(ctx, e["id"])
        out.append({**e, "current": e["id"] == cur_exam, "sessions": days["n"], "first_day": days["first"],
                    "last_day": days["last"], "duties": len(rows),
                    "people": len({r["staff_id"] for r in rows})})
    return out


def exam_create(ctx, name: str, copy_from: int | None = None, copy_assignments: bool = False) -> dict:
    """A new exam (exam round). copy_from repeats another exam's sessions, and with
    copy_assignments their distribution too; otherwise it starts with one session today."""
    name = str(name or "").strip()[:120]
    if not name:
        raise ServiceError("bad_value", "name")
    cur = current_id(ctx)
    with ctx.db.tx() as db:
        eid = db.conn.execute("INSERT INTO exams (name) VALUES (?)", (name,)).lastrowid
        first = None
        if copy_from:
            if copy_assignments:
                _stash(db.conn, cur)
            for se in db.conn.execute(f"SELECT se.* FROM sessions se WHERE se.exam_id = ? ORDER BY {ORDER}",
                                      (int(copy_from),)).fetchall():
                sid = db.conn.execute("INSERT INTO sessions (exam_id, day, period, note, start_time, end_time) "
                                      "VALUES (?,?,?,?,?,?)", (eid, se["day"], se["period"], se["note"],
                                                               se["start_time"], se["end_time"])).lastrowid
                first = first or sid
                db.conn.execute("INSERT INTO session_halls (session_id, hall_id) SELECT ?, hall_id FROM session_halls "
                                "WHERE session_id = ?", (sid, se["id"]))
                db.conn.execute("""INSERT INTO session_rows (session_id, hall_id, idx, kind, label, seats, stage, seq)
                                   SELECT ?, hall_id, idx, kind, label, seats, stage, seq FROM session_rows WHERE session_id = ?""",
                                (sid, se["id"]))
                if copy_assignments:
                    db.conn.execute("""INSERT INTO session_assignments (session_id, hall_id, staff_id, slot, head)
                                       SELECT ?, hall_id, staff_id, slot, head FROM session_assignments
                                       WHERE session_id = ?""", (sid, se["id"]))
        if first is None:
            first = db.conn.execute("INSERT INTO sessions (exam_id, day, period) VALUES (?, ?, 'morning')",
                                    (eid, date.today().isoformat())).lastrowid
    ctx.db.log("exam.create", name)
    switch(ctx, first)
    return {"id": eid, **state(ctx)}


def exam_update(ctx, id: int, name: str | None = None, notes: str | None = None) -> dict:
    e = ctx.db.one("SELECT * FROM exams WHERE id = ?", (int(id),))
    if not e:
        raise ServiceError("not_found", "Exam not found", {"id": id})
    n = e["name"] if name is None else str(name).strip()[:120]
    if not n:
        raise ServiceError("bad_value", "name")
    ctx.db.run("UPDATE exams SET name = ?, notes = ? WHERE id = ?",
               (n, e["notes"] if notes is None else str(notes)[:500], e["id"]))
    return {"exams": exams(ctx), **state(ctx)}


def exam_delete(ctx, id: int) -> dict:
    id = int(id)
    if id == current_exam_id(ctx):
        raise ServiceError("current_exam", "Open another exam before deleting this one")
    e = ctx.db.one("SELECT name FROM exams WHERE id = ?", (id,))
    if not e:
        raise ServiceError("not_found", "Exam not found", {"id": id})
    ctx.db.run("DELETE FROM exams WHERE id = ?", (id,))
    ctx.db.log("exam.delete", e["name"])
    return {"exams": exams(ctx)}


def exam_open(ctx, id: int) -> dict:
    sid = ctx.db.scalar(f"SELECT se.id FROM sessions se WHERE se.exam_id = ? ORDER BY {ORDER} LIMIT 1", (int(id),))
    if not sid:
        raise ServiceError("not_found", "Exam not found", {"id": id})
    return switch(ctx, sid)


# ---- counting duties -------------------------------------------------------------------
def duty_counts(ctx, exclude_current: bool = False) -> dict[int, int]:
    """How many times each person invigilates in this exam."""
    cur = current_id(ctx)
    out: dict[int, int] = {}
    for r in _rows(ctx, current_exam_id(ctx)):
        if exclude_current and r["session_id"] == cur:
            continue
        out[r["staff_id"]] = out.get(r["staff_id"], 0) + 1
    return out


def busy_same_day(ctx) -> dict[int, int]:
    """How many other sessions on the current session's day each person already invigilates."""
    cur = ctx.db.one("SELECT id, exam_id, day FROM sessions WHERE id = ?", (current_id(ctx),))
    if not cur or not cur["day"]:
        return {}
    out: dict[int, int] = {}
    for r in ctx.db.all("""SELECT sa.staff_id FROM session_assignments sa JOIN sessions se ON se.id = sa.session_id
                           WHERE se.exam_id = ? AND se.day = ? AND se.id <> ?""",
                        (cur["exam_id"], cur["day"], cur["id"])):
        out[r["staff_id"]] = out.get(r["staff_id"], 0) + 1
    return out


def clashes(ctx) -> dict[int, str]:
    """People who invigilate a session whose hours overlap the current one's (same day, both
    with hours): they cannot be in two halls at once. Maps the person to that session's hours."""
    cur = ctx.db.one("SELECT * FROM sessions WHERE id = ?", (current_id(ctx),))
    if not cur or not cur["day"] or not cur["start_time"] or not cur["end_time"]:
        return {}
    return {r["staff_id"]: f"{r['start_time']}-{r['end_time']}" for r in ctx.db.all(
        """SELECT sa.staff_id, se.start_time, se.end_time FROM session_assignments sa
           JOIN sessions se ON se.id = sa.session_id
           WHERE se.exam_id = ? AND se.day = ? AND se.id <> ? AND se.start_time <> '' AND se.end_time <> ''
             AND se.start_time < ? AND ? < se.end_time""",
        (cur["exam_id"], cur["day"], cur["id"], cur["end_time"], cur["start_time"]))}


def stats(ctx, exam_id: int | None = None) -> dict:
    """Per person: duties, times as hall head, absences, times as a substitute, and their sessions."""
    eid = int(exam_id) if exam_id else current_exam_id(ctx)
    sessions = {s["id"]: s for s in ctx.db.all(
        "SELECT id, day, period, start_time, end_time FROM sessions WHERE exam_id = ?", (eid,))}
    halls = {h["id"]: h["name"] for h in ctx.db.all("SELECT id, name FROM halls")}
    people = {p["id"]: {**p, "exempt": bool(p["exempt"]), "duties": 0, "heads": 0, "absences": 0,
                        "substitutions": 0, "sessions": []}
              for p in ctx.db.all("SELECT id, name, role, specialty, exempt FROM staff")}
    for r in _rows(ctx, eid):
        p = people.get(r["staff_id"])
        if not p:
            continue
        p["duties"] += 1
        p["heads"] += 1 if r["head"] else 0
        se = sessions.get(r["session_id"], {})
        p["sessions"].append({"session_id": r["session_id"], "day": se.get("day", ""), "period": se.get("period", ""),
                              "start_time": se.get("start_time", ""), "end_time": se.get("end_time", ""),
                              "hall": halls.get(r["hall_id"], ""), "head": bool(r["head"])})
    for r in ctx.db.all("""SELECT a.staff_id, a.substitute_id FROM absences a JOIN sessions se ON se.id = a.session_id
                           WHERE se.exam_id = ?""", (eid,)):
        if r["staff_id"] in people:
            people[r["staff_id"]]["absences"] += 1
        if r["substitute_id"] in people:
            people[r["substitute_id"]]["substitutions"] += 1
    rows = sorted(people.values(), key=lambda p: (-p["duties"], p["name"]))
    for p in rows:
        p["sessions"].sort(key=lambda x: (x["day"] == "", x["day"], x["period"] != "morning",
                                          x["start_time"] == "", x["start_time"]))
    active = [p["duties"] for p in rows if not p["exempt"]]
    exam = ctx.db.one("SELECT id, name FROM exams WHERE id = ?", (eid,))
    return {"exam": exam, "sessions": len(sessions), "people": rows,
            "total": sum(p["duties"] for p in rows),
            "min": min(active) if active else 0, "max": max(active) if active else 0,
            "average": round(sum(active) / len(active), 2) if active else 0}


def export_stats(ctx, exam_id: int | None = None, path: str | None = None, lang: str = "ar") -> dict:
    """The statistics as an Excel sheet."""
    import base64
    import io

    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    st = stats(ctx, exam_id)
    ar = lang != "en"
    roles = ({"head": "رئيس قسم", "rapporteur": "مقرر قسم", "employee": "موظف", "teacher": "تدريسي"} if ar else
             {"head": "Head of department", "rapporteur": "Rapporteur", "employee": "Employee", "teacher": "Teacher"})
    heads = (["ت", "الاسم", "الصفة", "الاختصاص", "المراقبات", "رئيس قاعة", "غياب", "بديل", "الجلسات"] if ar else
             ["No.", "Name", "Role", "Specialty", "Duties", "Hall head", "Absent", "Substitute", "Sessions"])
    per = {"morning": "صباحي" if ar else "morning", "evening": "مسائي" if ar else "evening"}
    wb = Workbook()
    ws = wb.active
    ws.title = (st["exam"]["name"] if st["exam"] else "UniSched")[:30]
    ws.sheet_view.rightToLeft = ar
    ws.append(heads)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="1F5A3D")
        c.alignment = Alignment(horizontal="center")
    for i, p in enumerate(st["people"], 1):
        ws.append([i, p["name"], roles.get(p["role"], p["role"]), p["specialty"], p["duties"], p["heads"],
                   p["absences"], p["substitutions"],
                   "، ".join(f"{s['day']} {per.get(s['period'], '')}"
                            f"{' ' + time12(s['start_time'], lang) + ' – ' + time12(s['end_time'], lang) if s['start_time'] else ''}"
                            f" ({s['hall']})"
                            for s in p["sessions"])])
    for col, w in zip("ABCDEFGHI", (6, 30, 14, 22, 11, 11, 9, 9, 70)):
        ws.column_dimensions[col].width = w
    buf = io.BytesIO()
    wb.save(buf)
    raw = buf.getvalue()
    name = f"UniSched-stats-{date.today().isoformat()}.xlsx"
    if path:
        with open(path, "wb") as f:
            f.write(raw)
        return {"path": path, "bytes": len(raw)}
    return {"file_name": name, "bytes": len(raw), "base64": base64.b64encode(raw).decode()}
