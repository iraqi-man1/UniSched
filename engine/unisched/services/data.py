"""Backup, restore and the activity log."""
from __future__ import annotations

import base64
import shutil
import sqlite3
import tempfile
from datetime import datetime
from pathlib import Path

from .errors import ServiceError


def backup(ctx, path: str | None = None) -> dict:
    """A consistent copy of the database (sqlite backup API)."""
    tmp = Path(tempfile.mkdtemp()) / "backup.unisched"
    dest = sqlite3.connect(tmp)
    with ctx.db.lock:
        ctx.db.conn.backup(dest)
    dest.close()
    name = f"UniSched-backup-{datetime.now():%Y-%m-%d-%H%M}.unisched"
    try:
        if path:
            shutil.copyfile(tmp, path)
            ctx.db.log("data.backup", path)
            return {"path": path, "bytes": Path(path).stat().st_size}
        raw = tmp.read_bytes()
        ctx.db.log("data.backup", name)
        return {"file_name": name, "bytes": len(raw), "base64": base64.b64encode(raw).decode()}
    finally:
        shutil.rmtree(tmp.parent, ignore_errors=True)


def restore(ctx, path: str | None = None, data: str | None = None) -> dict:
    """Replace the current data with a backup. The current data is saved first."""
    tmpdir = Path(tempfile.mkdtemp())
    src = tmpdir / "in.unisched"
    try:
        if path:
            shutil.copyfile(path, src)
        elif data:
            src.write_bytes(base64.b64decode(data.split(",", 1)[-1]))
        else:
            raise ServiceError("bad_value", "path or data")
        try:
            conn = sqlite3.connect(src)
            tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            conn.close()
        except sqlite3.DatabaseError:
            raise ServiceError("bad_backup", "This is not a UniSched backup")
        if not {"staff", "halls", "assignments"} <= tables:
            raise ServiceError("bad_backup", "This is not a UniSched backup")
        safety = Path(ctx.data_dir) / "backups" / f"before-restore-{datetime.now():%Y%m%d-%H%M%S}.unisched"
        safety.parent.mkdir(parents=True, exist_ok=True)
        backup(ctx, str(safety))
        incoming = sqlite3.connect(src)
        with ctx.db.lock:
            incoming.backup(ctx.db.conn)
        incoming.close()
        ctx.db.migrate()
        ctx.db.log("data.restore", path or "upload")
        return {"ok": True, "safety_copy": str(safety)}
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def activity(ctx, limit: int = 100) -> list[dict]:
    return ctx.db.all("SELECT id, at, action, detail FROM activity ORDER BY id DESC LIMIT ?", (int(limit),))


def reset_all(ctx) -> dict:
    """Delete every staff member, hall, location and duty (settings stay)."""
    before = backup(ctx, str(Path(ctx.data_dir) / "backups" / f"before-reset-{datetime.now():%Y%m%d-%H%M%S}.unisched"))
    with ctx.db.tx() as db:
        for t in ("absences", "session_assignments", "assignments", "session_rows", "hall_rows", "halls", "locations", "staff"):
            db.conn.execute(f"DELETE FROM {t}")
    ctx.db.log("data.reset")
    return {"ok": True, "safety_copy": before["path"]}
