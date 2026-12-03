"""Dashboard numbers, navigation badges, global search, system info."""
from __future__ import annotations

import platform
import sys

from .. import APP_NAME, __version__
from . import distribution


def dashboard(ctx) -> dict:
    db = ctx.db
    roles = {r["role"]: r["n"] for r in db.all("SELECT role, COUNT(*) n FROM staff GROUP BY role")}
    s = distribution.summary(ctx)
    halls = db.all(
        f"""SELECT h.id, h.name, h.proctors_needed, l.name AS location_name,
                  (SELECT COUNT(*) FROM assignments a WHERE a.hall_id = h.id) AS filled
           FROM halls h LEFT JOIN locations l ON l.id = h.location_id
           WHERE {distribution.LIVE}
           ORDER BY COALESCE(l.position, 1e9), h.position, h.id""")
    return {
        "staff": db.scalar("SELECT COUNT(*) FROM staff") or 0,
        "exempt": db.scalar("SELECT COUNT(*) FROM staff WHERE exempt = 1") or 0,
        "roles": {k: roles.get(k, 0) for k in ("head", "rapporteur", "employee", "teacher")},
        "halls": len(halls),
        "locations": db.scalar("SELECT COUNT(*) FROM locations") or 0,
        "seats": db.scalar(f"SELECT COALESCE(SUM(r.seats),0) FROM {distribution.sessions.ROWS} r JOIN halls h ON h.id = r.hall_id WHERE {distribution.LIVE}") or 0,
        "distribution": s,
        "hall_fill": halls[:60],
        "recent": db.all("SELECT at, action, detail FROM activity ORDER BY id DESC LIMIT 8"),
        "inactive_halls": s["inactive_halls"],
        "empty": not db.scalar("SELECT 1 FROM halls LIMIT 1") and not db.scalar("SELECT 1 FROM staff LIMIT 1"),
    }


def nav_badges(ctx) -> dict:
    s = distribution.summary(ctx)
    return {"distribution": s["open"] if s["needed"] else 0}


def search(ctx, query: str) -> list[dict]:
    q = f"%{(query or '').strip()}%"
    if q == "%%":
        return []
    out = [{"type": "staff", "id": r["id"], "title": r["name"], "hint": r["specialty"]}
           for r in ctx.db.all("SELECT id, name, specialty FROM staff WHERE name LIKE ? OR specialty LIKE ? LIMIT 8", (q, q))]
    out += [{"type": "hall", "id": r["id"], "title": r["name"], "hint": r["loc"] or ""}
            for r in ctx.db.all("""SELECT h.id, h.name, l.name loc FROM halls h LEFT JOIN locations l ON l.id = h.location_id
                                   WHERE h.name LIKE ? OR l.name LIKE ? LIMIT 8""", (q, q))]
    return out


def system_info(ctx) -> dict:
    return {"app": APP_NAME, "version": __version__, "python": sys.version.split()[0],
            "platform": platform.platform(), "data_dir": str(ctx.data_dir), "frozen": bool(getattr(sys, "frozen", False))}


def ping(ctx) -> dict:
    return {"ok": True, "version": __version__}


def echo(ctx, text: str = "") -> dict:
    """Used by the CI smoke test for an Arabic round-trip."""
    return {"text": text}
