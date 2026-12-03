"""The exam timetable: which stage of which department sits which subject, on which day, from when to when.

Each line is one exam. The number of students comes from the students list.
Exams of a day whose hours overlap sit at the same time, so they share the
halls: they make one sitting ("block"). Exams that do not overlap use the
halls again. The planner seats a day from these blocks.
"""
from __future__ import annotations

import re
from datetime import date

from . import seating, sessions
from .errors import ServiceError

_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")


def _mins(t: str) -> int:
    return int(t[:2]) * 60 + int(t[3:])


def parse_time(raw) -> str:
    """'8:30', '8:30 ص', '1:30 م', '13:30', '1:30pm' -> 'HH:MM'; '' when it cannot be read."""
    s = str(raw or "").strip().translate(_DIGITS).lower().replace("٫", ":").replace(".", ":")
    if not s:
        return ""
    m = re.match(r"^(\d{1,2})(?::(\d{1,2}))?(?::\d{1,2})?\s*(ص|م|صباحا|صباحاً|مساء|مساءً|am|pm|a\.m\.|p\.m\.)?$", s)
    if not m:
        return ""
    h, mm, suf = int(m.group(1)), int(m.group(2) or 0), m.group(3) or ""
    if suf in ("م", "مساء", "مساءً", "pm", "p.m.") and h < 12:
        h += 12
    if suf in ("ص", "صباحا", "صباحاً", "am", "a.m.") and h == 12:
        h = 0
    if not suf and 1 <= h <= 6:  # an exam at "2:00" with no ص/م is in the afternoon
        h += 12
    if not (0 <= h < 24 and 0 <= mm < 60):
        return ""
    return f"{h:02d}:{mm:02d}"


def parse_day(raw) -> str:
    """'2026-12-06', '6/12/2026', '6-12-2026', '2026/12/6' -> 'YYYY-MM-DD'; '' when it cannot be read."""
    s = str(raw or "").strip().translate(_DIGITS)
    s = s.split(" ")[0] if re.match(r"^\d{4}-\d{2}-\d{2} ", s) else s  # a date cell read as "2026-12-06 00:00:00"
    m = re.match(r"^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$", s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    else:
        m = re.match(r"^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$", s)
        if not m:
            return ""
        d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        y += 2000 if y < 100 else 0
    try:
        return date(y, mo, d).isoformat()
    except ValueError:
        return ""


def _clean(data: dict) -> dict:
    day = parse_day(data.get("day"))
    if not day:
        raise ServiceError("bad_value", "day")
    a, b = parse_time(data.get("start_time")), parse_time(data.get("end_time"))
    if not a or not b:
        raise ServiceError("bad_time", "Give every exam its hours", {"time": data.get("start_time") or data.get("end_time") or ""})
    if b <= a:
        raise ServiceError("bad_time", "The exam ends before it starts", {"time": b})
    g = seating.group(data.get("department", ""), data.get("stage", ""))
    if not g["specialty"] and not g["stage"]:
        raise ServiceError("bad_value", "stage")
    subject = " ".join(str(data.get("subject") or "").split())[:80]
    return {"day": day, "start_time": a, "end_time": b, "department": g["specialty"], "stage": g["stage"], "subject": subject}


def _students(ctx) -> dict[tuple[str, str], int]:
    return {(r["department"], r["stage"]): r["students"] for r in ctx.db.all("SELECT department, stage, students FROM cohorts")}


def list_(ctx, day: str | None = None) -> list[dict]:
    eid = sessions.current_exam_id(ctx)
    sql, args = "SELECT * FROM timetable WHERE exam_id = ?", [eid]
    if day:
        sql += " AND day = ?"
        args.append(day)
    rows = ctx.db.all(sql + " ORDER BY day, start_time, end_time, department, stage", args)
    n = _students(ctx)
    for r in rows:
        r["students"] = n.get((r["department"], r["stage"]), 0)
    return rows


def create(ctx, data: dict) -> dict:
    d = _clean(data)
    eid = sessions.current_exam_id(ctx)
    i = ctx.db.conn.execute(
        "INSERT INTO timetable (exam_id, day, start_time, end_time, department, stage, subject) VALUES (?,?,?,?,?,?,?)",
        (eid, *d.values())).lastrowid
    ctx.db.log("timetable.add", f"{d['day']} {d['department']} {d['stage']}")
    return {"id": i, **d}


def update(ctx, id: int, data: dict) -> dict:
    if not ctx.db.scalar("SELECT 1 FROM timetable WHERE id = ?", (int(id),)):
        raise ServiceError("not_found", "Exam not found", {"id": id})
    d = _clean(data)
    ctx.db.run("UPDATE timetable SET day = ?, start_time = ?, end_time = ?, department = ?, stage = ?, subject = ? WHERE id = ?",
               (*d.values(), int(id)))
    return {"id": int(id), **d}


def delete(ctx, ids: list[int]) -> dict:
    ids = [int(i) for i in ids or []]
    if not ids:
        return {"deleted": 0, "snapshot": []}
    marks = ",".join("?" for _ in ids)
    snap = ctx.db.all(f"SELECT * FROM timetable WHERE id IN ({marks})", ids)
    ctx.db.run(f"DELETE FROM timetable WHERE id IN ({marks})", ids)
    return {"deleted": len(snap), "snapshot": snap}


def restore(ctx, snapshot: list[dict]) -> dict:
    with ctx.db.tx() as db:
        for r in snapshot or []:
            db.conn.execute("INSERT OR IGNORE INTO timetable (id, exam_id, day, start_time, end_time, department, stage, subject) "
                            "VALUES (?,?,?,?,?,?,?,?)", (r["id"], r["exam_id"], r["day"], r["start_time"], r["end_time"],
                                                         r["department"], r["stage"], r["subject"]))
    return {"restored": len(snapshot or [])}


def import_rows(ctx, rows: list[dict], replace: bool = False) -> dict:
    """Add exams pasted from Excel. Lines that cannot be read come back in `skipped`.
    replace clears the open exam's timetable first."""
    good, skipped = [], []
    for i, r in enumerate(rows or [], 1):
        try:
            good.append(_clean(r))
        except ServiceError as e:
            skipped.append({"row": i, "code": e.code, "text": " · ".join(str(r.get(k) or "") for k in
                                                                         ("day", "start_time", "end_time", "department", "stage", "subject"))})
    eid = sessions.current_exam_id(ctx)
    with ctx.db.tx() as db:
        if replace:
            db.conn.execute("DELETE FROM timetable WHERE exam_id = ?", (eid,))
        have = {tuple(x) for x in db.conn.execute(
            "SELECT day, start_time, end_time, department, stage, subject FROM timetable WHERE exam_id = ?", (eid,))}
        added = 0
        for d in good:
            if tuple(d.values()) in have:
                continue
            have.add(tuple(d.values()))
            db.conn.execute("INSERT INTO timetable (exam_id, day, start_time, end_time, department, stage, subject) "
                            "VALUES (?,?,?,?,?,?,?)", (eid, *d.values()))
            added += 1
    ctx.db.log("timetable.import", str(added))
    return {"added": added, "skipped": skipped}


def blocks(ctx, day: str) -> list[dict]:
    """The sittings of a day: exams whose hours overlap sit together and share the halls."""
    out: list[dict] = []
    for r in list_(ctx, day):
        if out and _mins(r["start_time"]) < _mins(out[-1]["end_time"]):
            b = out[-1]
            b["end_time"] = max(b["end_time"], r["end_time"])
        else:
            b = {"start_time": r["start_time"], "end_time": r["end_time"], "exams": []}
            out.append(b)
        b["exams"].append(r)
    for b in out:
        b["students"] = sum(e["students"] for e in b["exams"])
    return out


def days(ctx) -> list[dict]:
    """Days of the open exam's timetable, with their sittings."""
    return [{"day": d["day"], "blocks": blocks(ctx, d["day"])}
            for d in ctx.db.all("SELECT DISTINCT day FROM timetable WHERE exam_id = ? ORDER BY day", (sessions.current_exam_id(ctx),))]


def problems(ctx) -> list[dict]:
    """What to fix before seating: a stage with two exams at once, exams of a stage with no students,
    and sittings with more students than seats."""
    out: list[dict] = []
    seats = ctx.db.scalar(f"""SELECT COALESCE(SUM(r.seats), 0) FROM hall_rows r JOIN halls h ON h.id = r.hall_id
                              WHERE {sessions.ON} AND r.kind <> 'empty'""") or 0
    for d in days(ctx):
        for b in d["blocks"]:
            ex = b["exams"]
            for i, a in enumerate(ex):
                for c in ex[i + 1:]:
                    if (a["department"], a["stage"]) == (c["department"], c["stage"]) and \
                            _mins(c["start_time"]) < _mins(a["end_time"]) and _mins(a["start_time"]) < _mins(c["end_time"]):
                        out.append({"code": "double", "day": d["day"], "group": seating.name(seating.group(a["department"], a["stage"])),
                                    "ids": [a["id"], c["id"]], "a": a["subject"], "b": c["subject"]})
            for e in ex:
                if not e["students"]:
                    out.append({"code": "no_students", "day": d["day"], "ids": [e["id"]],
                                "group": seating.name(seating.group(e["department"], e["stage"]))})
            if b["students"] > seats:
                out.append({"code": "short", "day": d["day"], "start_time": b["start_time"], "end_time": b["end_time"],
                            "students": b["students"], "seats": seats, "ids": [e["id"] for e in ex]})
    return out


def export_excel(ctx, path: str | None = None, lang: str = "ar") -> dict:
    """The timetable as an Excel sheet; with no exams yet, an empty one to fill in and paste back."""
    import base64
    import io

    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    ar = lang != "en"
    heads = (["اليوم", "من", "إلى", "القسم", "المرحلة", "المادة", "الطلاب"] if ar else
             ["Day", "From", "To", "Department", "Stage", "Subject", "Students"])
    wb = Workbook()
    ws = wb.active
    ws.title = "الجدول" if ar else "Timetable"
    ws.sheet_view.rightToLeft = ar
    ws.append(heads)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="1F5A3D")
        c.alignment = Alignment(horizontal="center")
    rows = list_(ctx)
    for r in rows:
        ws.append([r["day"], sessions.time12(r["start_time"], lang), sessions.time12(r["end_time"], lang),
                   r["department"], r["stage"], r["subject"], r["students"]])
    if not rows:
        ws.append([date.today().isoformat(), "8:30 ص" if ar else "8:30 am", "10:30 ص" if ar else "10:30 am",
                   "علوم الحاسوب" if ar else "Computer science", "الثانية" if ar else "Second", "البرمجة" if ar else "Programming", ""])
    for col, w in zip("ABCDEFG", (13, 11, 11, 24, 14, 24, 10)):
        ws.column_dimensions[col].width = w
    buf = io.BytesIO()
    wb.save(buf)
    raw = buf.getvalue()
    name = f"UniSched-timetable-{date.today().isoformat()}.xlsx"
    if path:
        with open(path, "wb") as f:
            f.write(raw)
        return {"path": path, "bytes": len(raw), "file_name": name}
    return {"file_name": name, "bytes": len(raw), "base64": base64.b64encode(raw).decode()}
