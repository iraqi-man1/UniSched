"""JSON-RPC dispatcher: one JSON object per line over stdio, or POST /rpc on localhost."""
from __future__ import annotations

import inspect
import json
import sys
import threading
import traceback
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from ..db.schema import Database
from ..services import app, data, demo, distribution, halls, locations, planner, reports, seating, sessions, staff, timetable, updates
from ..services.errors import ServiceError


@dataclass
class Context:
    db: Database
    data_dir: Path


METHODS = {
    "app.ping": app.ping, "app.echo": app.echo, "app.dashboard": app.dashboard, "app.navBadges": app.nav_badges,
    "app.search": app.search, "app.systemInfo": app.system_info,

    "staff.list": staff.list_, "staff.get": staff.get, "staff.create": staff.create, "staff.update": staff.update,
    "staff.setExempt": staff.set_exempt, "staff.delete": staff.delete, "staff.restore": staff.restore,
    "staff.import": staff.import_rows,

    "locations.list": locations.list_, "locations.create": locations.create, "locations.update": locations.update,
    "locations.delete": locations.delete, "locations.moveHalls": locations.move_halls,
    "locations.reorder": locations.reorder, "locations.setActive": locations.set_active,

    "halls.list": halls.list_, "halls.get": halls.get, "halls.create": halls.create,
    "halls.createMany": halls.create_many, "halls.update": halls.update, "halls.duplicate": halls.duplicate,
    "halls.applyStructure": halls.apply_structure, "halls.reorder": halls.reorder, "halls.delete": halls.delete,
    "halls.restore": halls.restore, "halls.suggestions": halls.suggestions,
    "halls.setActive": halls.set_active,

    "dist.summary": distribution.summary, "dist.candidates": distribution.candidates,
    "dist.assign": distribution.assign, "dist.unassign": distribution.unassign, "dist.auto": distribution.auto,
    "dist.clear": distribution.clear, "dist.snapshot": distribution.snapshot, "dist.restore": distribution.restore,
    "dist.rules": distribution.rules, "dist.setRules": distribution.set_rules,
    "dist.setHead": distribution.set_head, "dist.substitute": distribution.substitute,
    "dist.unsubstitute": distribution.unsubstitute, "dist.absences": distribution.absences,

    "halls.split": halls.split, "halls.resetSeating": halls.reset_seating, "halls.merge": halls.merge,
    "students.list": planner.cohorts, "students.save": planner.save_cohorts,
    "planner.preview": planner.preview, "planner.apply": planner.apply,
    "planner.previewDay": planner.preview_day, "planner.applyDay": planner.apply_day,
    "timetable.list": timetable.list_, "timetable.create": timetable.create, "timetable.update": timetable.update,
    "timetable.delete": timetable.delete, "timetable.restore": timetable.restore, "timetable.import": timetable.import_rows,
    "timetable.days": timetable.days, "timetable.problems": timetable.problems, "timetable.exportExcel": timetable.export_excel,
    "seating.rules": seating.rules, "seating.setRules": seating.set_rules,
    "halls.proctorRule": halls.proctor_rule, "halls.setProctorRule": halls.set_proctor_rule,
    "sessions.state": sessions.state, "sessions.list": sessions.list_, "sessions.create": sessions.create,
    "sessions.update": sessions.update, "sessions.delete": sessions.delete, "sessions.open": sessions.switch,
    "sessions.stats": sessions.stats, "sessions.exportStats": sessions.export_stats,
    "exams.list": sessions.exams, "exams.create": sessions.exam_create, "exams.update": sessions.exam_update,
    "exams.delete": sessions.exam_delete, "exams.open": sessions.exam_open,

    "reports.settings": reports.get_settings, "reports.saveSettings": reports.save_settings,
    "reports.resetSettings": reports.reset_settings, "reports.setLogo": reports.set_logo,
    "reports.preview": reports.preview, "reports.export": reports.export, "reports.exportExcel": reports.export_excel,

    "data.backup": data.backup, "data.restore": data.restore, "data.activity": data.activity,
    "data.reset": data.reset_all, "demo.load": demo.load,

    "updates.check": updates.check, "updates.download": updates.download, "updates.status": updates.status,
    "updates.cancel": updates.cancel,
}


class Dispatcher:
    def __init__(self, data_dir: Path | str, db_path: str | None = None):
        data_dir = Path(data_dir)
        data_dir.mkdir(parents=True, exist_ok=True)
        self.ctx = Context(db=Database(db_path or data_dir / "unisched.db"), data_dir=data_dir)
        self.log_path = data_dir / "logs" / "engine.log"
        self.log_path.parent.mkdir(parents=True, exist_ok=True)

    def call(self, method: str, params: dict | None = None):
        fn = METHODS.get(method)
        if not fn:
            raise ServiceError("unknown_method", f"Unknown method {method}")
        params = params or {}
        if not isinstance(params, dict):
            raise ServiceError("bad_params", "params must be an object")
        sig = inspect.signature(fn)
        accepted = {k: v for k, v in params.items() if k in sig.parameters and k != "ctx"}
        try:
            return fn(self.ctx, **accepted)
        except TypeError as e:
            if "argument" in str(e):
                raise ServiceError("bad_params", str(e))
            raise

    def handle(self, request: dict) -> dict:
        rid = request.get("id")
        try:
            return {"id": rid, "result": self.call(request.get("method", ""), request.get("params"))}
        except ServiceError as e:
            return {"id": rid, "error": {"code": e.code, "message": e.message, "data": e.data}}
        except Exception as e:  # unexpected: log it, answer cleanly
            with open(self.log_path, "a", encoding="utf-8") as f:
                f.write(traceback.format_exc() + "\n")
            return {"id": rid, "error": {"code": "internal", "message": str(e), "data": {"type": type(e).__name__}}}

    # transports --------------------------------------------------------
    def serve_stdio(self):
        out_lock = threading.Lock()
        stdin = sys.stdin.buffer if hasattr(sys.stdin, "buffer") else sys.stdin
        stdout = sys.stdout.buffer if hasattr(sys.stdout, "buffer") else sys.stdout

        def respond(req):
            reply = self.handle(req)
            line = (json.dumps(reply, ensure_ascii=False) + "\n").encode("utf-8")
            with out_lock:
                stdout.write(line)
                stdout.flush()

        for raw in stdin:
            raw = raw.strip()
            if not raw:
                continue
            try:
                req = json.loads(raw.decode("utf-8") if isinstance(raw, bytes) else raw)
            except ValueError:
                respond_err = {"id": None, "error": {"code": "parse_error", "message": "Invalid JSON"}}
                with out_lock:
                    stdout.write((json.dumps(respond_err) + "\n").encode())
                    stdout.flush()
                continue
            # each request on its own thread so a slow report never blocks a status call
            threading.Thread(target=respond, args=(req,), daemon=True).start()

    def serve_web(self, host: str, port: int, static_dir: Path | None = None):
        dispatcher = self
        static = Path(static_dir) if static_dir else None

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, code, body: bytes, ctype="application/json; charset=utf-8"):
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                if self.path != "/rpc":
                    return self._send(404, b"{}")
                n = int(self.headers.get("Content-Length") or 0)
                try:
                    req = json.loads(self.rfile.read(n).decode("utf-8"))
                except ValueError:
                    return self._send(400, b'{"error":{"code":"parse_error"}}')
                self._send(200, json.dumps(dispatcher.handle(req), ensure_ascii=False).encode("utf-8"))

            def do_GET(self):
                if not static:
                    return self._send(404, b"not found", "text/plain")
                rel = self.path.split("?")[0].lstrip("/") or "index.html"
                p = (static / rel).resolve()
                if not str(p).startswith(str(static.resolve())) or not p.is_file():
                    p = static / "index.html"
                types = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
                         ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png"}
                self._send(200, p.read_bytes(), types.get(p.suffix, "application/octet-stream"))

        server = ThreadingHTTPServer((host, port), Handler)
        print(f"UniSched engine on http://{host}:{port}", flush=True)
        server.serve_forever()
