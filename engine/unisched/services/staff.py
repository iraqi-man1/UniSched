"""Staff (invigilators): teachers, employees, heads of department, rapporteurs."""
from __future__ import annotations

from .errors import ServiceError

ROLES = ("head", "rapporteur", "employee", "teacher")
FIELDS = ("name", "role", "specialty", "exempt", "exempt_reason", "ground_only", "phone", "notes")


def _clean(data: dict, partial: bool = False) -> dict:
    out: dict = {}
    for k in FIELDS:
        if k not in data:
            continue
        v = data[k]
        if k in ("exempt", "ground_only"):
            v = 1 if v else 0
        elif v is None:
            v = ""
        else:
            v = " ".join(str(v).split()) if k == "name" else str(v).strip()
        out[k] = v
    if not partial or "name" in out:
        if not out.get("name"):
            raise ServiceError("name_required", "Name is required")
        if len(out["name"]) > 120:
            raise ServiceError("name_too_long", "Name is too long")
    if "role" in out and out["role"] not in ROLES:
        raise ServiceError("bad_role", f"Unknown role {out['role']!r}")
    if out.get("exempt") == 0 and "exempt_reason" not in data:
        out["exempt_reason"] = ""
    return out


def _row(ctx, staff_id: int) -> dict:
    r = ctx.db.one(
        """SELECT s.*, a.hall_id, h.name AS hall_name, a.slot
           FROM staff s LEFT JOIN assignments a ON a.staff_id = s.id
           LEFT JOIN halls h ON h.id = a.hall_id WHERE s.id = ?""",
        (staff_id,),
    )
    if not r:
        raise ServiceError("not_found", "Staff member not found", {"id": staff_id})
    r["exempt"] = bool(r["exempt"])
    r["ground_only"] = bool(r["ground_only"])
    return r


def list_(ctx, query: str = "", role: str = "", status: str = "") -> list[dict]:
    sql = """SELECT s.*, a.hall_id, h.name AS hall_name, a.slot
             FROM staff s LEFT JOIN assignments a ON a.staff_id = s.id
             LEFT JOIN halls h ON h.id = a.hall_id WHERE 1=1"""
    args: list = []
    if query:
        sql += " AND (s.name LIKE ? OR s.specialty LIKE ? OR s.phone LIKE ?)"
        q = f"%{query.strip()}%"
        args += [q, q, q]
    if role:
        sql += " AND s.role = ?"
        args.append(role)
    if status == "exempt":
        sql += " AND s.exempt = 1"
    elif status == "available":
        sql += " AND s.exempt = 0"
    elif status == "assigned":
        sql += " AND a.id IS NOT NULL"
    elif status == "free":
        sql += " AND s.exempt = 0 AND a.id IS NULL"
    sql += " ORDER BY s.name COLLATE NOCASE"
    rows = ctx.db.all(sql, args)
    for r in rows:
        r["exempt"] = bool(r["exempt"])
        r["ground_only"] = bool(r["ground_only"])
    return rows


def get(ctx, id: int) -> dict:
    return _row(ctx, id)


def create(ctx, data: dict) -> dict:
    d = _clean(data)
    d.setdefault("role", "teacher")
    if ctx.db.scalar("SELECT id FROM staff WHERE name = ? COLLATE NOCASE", (d["name"],)):
        raise ServiceError("duplicate_name", "A staff member with this name exists", {"name": d["name"]})
    cols = ", ".join(d)
    marks = ", ".join("?" for _ in d)
    new_id = ctx.db.run(f"INSERT INTO staff ({cols}) VALUES ({marks})", list(d.values()))
    ctx.db.log("staff.create", d["name"])
    return _row(ctx, new_id)


def update(ctx, id: int, data: dict) -> dict:
    _row(ctx, id)
    d = _clean(data, partial=True)
    if not d:
        return _row(ctx, id)
    if "name" in d and ctx.db.scalar(
        "SELECT id FROM staff WHERE name = ? COLLATE NOCASE AND id <> ?", (d["name"], id)
    ):
        raise ServiceError("duplicate_name", "A staff member with this name exists", {"name": d["name"]})
    with ctx.db.tx() as db:
        sets = ", ".join(f"{k} = ?" for k in d)
        db.conn.execute(f"UPDATE staff SET {sets}, updated_at = datetime('now') WHERE id = ?", [*d.values(), id])
        if d.get("exempt") == 1:
            # an exempt person is never on duty
            db.conn.execute("DELETE FROM assignments WHERE staff_id = ?", (id,))
        if d.get("ground_only") == 1:
            # ground floor only: leave any hall that is upstairs
            db.conn.execute("""DELETE FROM assignments WHERE staff_id = ? AND hall_id IN
                               (SELECT id FROM halls WHERE floor <> 0)""", (id,))
    ctx.db.log("staff.update", str(id))
    return _row(ctx, id)


def set_exempt(ctx, ids: list[int], exempt: bool, reason: str = "") -> dict:
    ids = [int(i) for i in ids]
    if not ids:
        return {"changed": 0, "unassigned": 0}
    marks = ",".join("?" for _ in ids)
    with ctx.db.tx() as db:
        unassigned = 0
        if exempt:
            unassigned = db.conn.execute(
                f"SELECT COUNT(*) FROM assignments WHERE staff_id IN ({marks})", ids
            ).fetchone()[0]
            db.conn.execute(f"DELETE FROM assignments WHERE staff_id IN ({marks})", ids)
        cur = db.conn.execute(
            f"UPDATE staff SET exempt = ?, exempt_reason = ?, updated_at = datetime('now') WHERE id IN ({marks})",
            [1 if exempt else 0, reason.strip() if exempt else "", *ids],
        )
    ctx.db.log("staff.exempt" if exempt else "staff.unexempt", f"{len(ids)}")
    return {"changed": cur.rowcount, "unassigned": unassigned}


def delete(ctx, ids: list[int]) -> dict:
    """Delete and return full rows (with assignments) so the UI can undo."""
    ids = [int(i) for i in ids]
    if not ids:
        return {"deleted": 0, "snapshot": []}
    marks = ",".join("?" for _ in ids)
    snapshot = ctx.db.all(f"SELECT * FROM staff WHERE id IN ({marks})", ids)
    assigns = ctx.db.all(f"SELECT hall_id, staff_id, slot FROM assignments WHERE staff_id IN ({marks})", ids)
    for s in snapshot:
        s["assignment"] = next((a for a in assigns if a["staff_id"] == s["id"]), None)
    with ctx.db.tx() as db:
        db.conn.execute(f"DELETE FROM staff WHERE id IN ({marks})", ids)
    ctx.db.log("staff.delete", f"{len(snapshot)}")
    return {"deleted": len(snapshot), "snapshot": snapshot}


def restore(ctx, snapshot: list[dict]) -> dict:
    """Undo of delete: re-insert rows with their original ids and duties if still free."""
    restored = 0
    with ctx.db.tx() as db:
        for s in snapshot:
            if db.conn.execute("SELECT 1 FROM staff WHERE id = ? OR name = ? COLLATE NOCASE", (s["id"], s["name"])).fetchone():
                continue
            db.conn.execute(
                """INSERT INTO staff (id, name, role, specialty, exempt, exempt_reason, ground_only, phone, notes,
                   created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (s["id"], s["name"], s["role"], s.get("specialty", ""), 1 if s.get("exempt") else 0,
                 s.get("exempt_reason", ""), 1 if s.get("ground_only") else 0, s.get("phone", ""), s.get("notes", ""),
                 s.get("created_at"), s.get("updated_at")),
            )
            a = s.get("assignment")
            if a and db.conn.execute("SELECT 1 FROM halls WHERE id = ?", (a["hall_id"],)).fetchone() and not db.conn.execute(
                "SELECT 1 FROM assignments WHERE hall_id = ? AND slot = ?", (a["hall_id"], a["slot"])
            ).fetchone():
                db.conn.execute("INSERT INTO assignments (hall_id, staff_id, slot) VALUES (?,?,?)", (a["hall_id"], s["id"], a["slot"]))
            restored += 1
    ctx.db.log("staff.restore", str(restored))
    return {"restored": restored}


def import_rows(ctx, rows: list[dict]) -> dict:
    """Bulk add from a pasted table or a spreadsheet. Skips duplicates and blanks."""
    added, skipped = 0, []
    role_words = {
        "رئيس قسم": "head", "رئيس": "head", "head": "head",
        "مقرر قسم": "rapporteur", "مقرر": "rapporteur", "rapporteur": "rapporteur",
        "موظف": "employee", "employee": "employee",
        "تدريسي": "teacher", "teacher": "teacher", "": "teacher",
    }
    for i, raw in enumerate(rows):
        name = " ".join(str(raw.get("name", "")).split())
        if not name:
            continue
        role = role_words.get(str(raw.get("role", "")).strip().lower(), None)
        if role is None:
            role = role_words.get(str(raw.get("role", "")).strip(), "teacher")
        exempt_raw = str(raw.get("exempt", "")).strip().lower()
        exempt = exempt_raw in ("1", "true", "yes", "نعم", "معفي", "معفى", "x", "✓")
        ground = str(raw.get("ground_only", "")).strip().lower() in ("1", "true", "yes", "نعم", "حامل", "أرضي", "طابق أرضي", "طابق أرضي فقط", "ground", "x", "✓")
        try:
            create(ctx, {"name": name, "role": role, "specialty": raw.get("specialty", ""),
                         "exempt": exempt, "ground_only": ground, "phone": raw.get("phone", "")})
            added += 1
        except ServiceError as e:
            skipped.append({"row": i + 1, "name": name, "code": e.code})
    return {"added": added, "skipped": skipped}
