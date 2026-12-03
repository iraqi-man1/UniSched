"""SQLite schema and migrations.

Each migration is a list of statements; `user_version` records how many ran.
Never edit a shipped migration: append a new one.
"""
from __future__ import annotations

import sqlite3
import threading
from pathlib import Path

MIGRATIONS: list[list[str]] = [
    [
        """CREATE TABLE staff (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'teacher'
                CHECK (role IN ('head','rapporteur','employee','teacher')),
            specialty TEXT NOT NULL DEFAULT '',
            exempt INTEGER NOT NULL DEFAULT 0,
            exempt_reason TEXT NOT NULL DEFAULT '',
            ground_only INTEGER NOT NULL DEFAULT 0,
            phone TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )""",
        "CREATE UNIQUE INDEX staff_name ON staff(name COLLATE NOCASE)",
        """CREATE TABLE locations (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )""",
        "CREATE UNIQUE INDEX locations_name ON locations(name COLLATE NOCASE)",
        """CREATE TABLE halls (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
            floor INTEGER NOT NULL DEFAULT 0 CHECK (floor BETWEEN -3 AND 30),
            proctors_needed INTEGER NOT NULL DEFAULT 2 CHECK (proctors_needed BETWEEN 0 AND 12),
            notes TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )""",
        """CREATE TABLE hall_rows (
            id INTEGER PRIMARY KEY,
            hall_id INTEGER NOT NULL REFERENCES halls(id) ON DELETE CASCADE,
            idx INTEGER NOT NULL,
            kind TEXT NOT NULL DEFAULT 'stage'
                CHECK (kind IN ('stage','subject','specialty','empty')),
            label TEXT NOT NULL DEFAULT '',
            seats INTEGER NOT NULL DEFAULT 8 CHECK (seats BETWEEN 0 AND 60),
            UNIQUE (hall_id, idx)
        )""",
        """CREATE TABLE assignments (
            id INTEGER PRIMARY KEY,
            hall_id INTEGER NOT NULL REFERENCES halls(id) ON DELETE CASCADE,
            staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
            slot INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (staff_id),
            UNIQUE (hall_id, slot)
        )""",
        """CREATE TABLE activity (
            id INTEGER PRIMARY KEY,
            at TEXT NOT NULL DEFAULT (datetime('now')),
            action TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT ''
        )""",
        "CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    ],
    # 2: a location or a hall can be switched off for an exam without deleting it
    [
        "ALTER TABLE locations ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))",
        "ALTER TABLE halls ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))",
    ],
    # 3: exams (the archive) with their sessions (day, morning or evening). `assignments` stays the
    # distribution of the session being worked on; every other session's distribution is kept in
    # session_assignments and swapped in when that session is opened. Plus the hall head and absences.
    [
        """CREATE TABLE exams (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )""",
        """CREATE TABLE sessions (
            id INTEGER PRIMARY KEY,
            exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
            day TEXT NOT NULL DEFAULT '',
            period TEXT NOT NULL DEFAULT 'morning' CHECK (period IN ('morning', 'evening')),
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )""",
        """CREATE TABLE session_assignments (
            session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            hall_id INTEGER NOT NULL REFERENCES halls(id) ON DELETE CASCADE,
            staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
            slot INTEGER NOT NULL,
            head INTEGER NOT NULL DEFAULT 0,
            UNIQUE (session_id, staff_id),
            UNIQUE (session_id, hall_id, slot)
        )""",
        """CREATE TABLE absences (
            id INTEGER PRIMARY KEY,
            session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
            hall_id INTEGER REFERENCES halls(id) ON DELETE SET NULL,
            slot INTEGER NOT NULL DEFAULT 0,
            substitute_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
            note TEXT NOT NULL DEFAULT '',
            at TEXT NOT NULL DEFAULT (datetime('now'))
        )""",
        "ALTER TABLE assignments ADD COLUMN head INTEGER NOT NULL DEFAULT 0 CHECK (head IN (0, 1))",
        "INSERT INTO exams (id, name) VALUES (1, 'الامتحانات')",
        "INSERT INTO sessions (id, exam_id, day, period) VALUES (1, 1, date('now', 'localtime'), 'morning')",
        "INSERT OR REPLACE INTO kv (key, value) VALUES ('current_session', '1')",
    ],
    # 4: several sessions in a morning or an evening, each with its hours ("09:00", "11:00")
    [
        "ALTER TABLE sessions ADD COLUMN start_time TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE sessions ADD COLUMN end_time TEXT NOT NULL DEFAULT ''",
    ],
    # 5: the halls a session uses (none listed: every hall that is switched on)
    [
        """CREATE TABLE session_halls (
            session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            hall_id INTEGER NOT NULL REFERENCES halls(id) ON DELETE CASCADE,
            PRIMARY KEY (session_id, hall_id)
        )""",
    ],
    # 6: invigilators worked out from the number of students, and big halls split into sectors
    [
        "ALTER TABLE halls ADD COLUMN proctors_auto INTEGER NOT NULL DEFAULT 1 CHECK (proctors_auto IN (0, 1))",
        "ALTER TABLE halls ADD COLUMN group_id INTEGER",
        "ALTER TABLE halls ADD COLUMN group_name TEXT NOT NULL DEFAULT ''",
    ],
    # 7: a session's own seating of a hall (which stage sits in which row in that shift)
    [
        """CREATE TABLE session_rows (
            id INTEGER PRIMARY KEY,
            session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            hall_id INTEGER NOT NULL REFERENCES halls(id) ON DELETE CASCADE,
            idx INTEGER NOT NULL,
            kind TEXT NOT NULL CHECK (kind IN ('stage', 'subject', 'specialty', 'empty', 'mixed')),
            label TEXT NOT NULL DEFAULT '',
            seats INTEGER NOT NULL DEFAULT 0 CHECK (seats BETWEEN 0 AND 60),
            stage TEXT NOT NULL DEFAULT '',
            seq TEXT NOT NULL DEFAULT ''  -- seat by seat, front to back: [[specialty, stage] | null, ...]
        )""",
        # a subject or specialty row can also name its stage ("analytics, second stage")
        "ALTER TABLE hall_rows ADD COLUMN stage TEXT NOT NULL DEFAULT ''",
        # may neighbours share a specialty when their stages differ? '' = as the general setting
        "ALTER TABLE halls ADD COLUMN mix_stages TEXT NOT NULL DEFAULT ''",
        "CREATE INDEX session_rows_by_hall ON session_rows (session_id, hall_id, idx)",
        # the students: each department's stages and how many students each has
        """CREATE TABLE cohorts (
            id INTEGER PRIMARY KEY,
            department TEXT NOT NULL DEFAULT '',
            stage TEXT NOT NULL DEFAULT '',
            students INTEGER NOT NULL DEFAULT 0 CHECK (students BETWEEN 0 AND 100000),
            position INTEGER NOT NULL DEFAULT 0
        )""",
    ],
    # 8: the exam timetable (who sits which subject when) and halls that belong to a department
    [
        """CREATE TABLE timetable (
            id INTEGER PRIMARY KEY,
            exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
            day TEXT NOT NULL,
            start_time TEXT NOT NULL,
            end_time TEXT NOT NULL,
            department TEXT NOT NULL DEFAULT '',
            stage TEXT NOT NULL DEFAULT '',
            subject TEXT NOT NULL DEFAULT ''
        )""",
        "CREATE INDEX timetable_by_day ON timetable (exam_id, day, start_time)",
        # '' = a hall for everyone; a department's own halls are filled with its students first
        "ALTER TABLE halls ADD COLUMN department TEXT NOT NULL DEFAULT ''",
    ],
]


class Database:
    """One connection shared by the dispatcher, guarded by a lock."""

    def __init__(self, path: Path | str):
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.conn.execute("PRAGMA journal_mode = WAL" if self.path != ":memory:" else "PRAGMA journal_mode = MEMORY")
        self.lock = threading.RLock()
        self.migrate()

    def migrate(self) -> None:
        with self.lock:
            version = self.conn.execute("PRAGMA user_version").fetchone()[0]
            for i, statements in enumerate(MIGRATIONS[version:], start=version + 1):
                self.conn.execute("BEGIN")
                try:
                    for s in statements:
                        self.conn.execute(s)
                    self.conn.execute(f"PRAGMA user_version = {i}")
                    self.conn.execute("COMMIT")
                except Exception:
                    self.conn.execute("ROLLBACK")
                    raise

    # helpers -----------------------------------------------------------
    def all(self, sql: str, args: tuple | list = ()) -> list[dict]:
        with self.lock:
            return [dict(r) for r in self.conn.execute(sql, args).fetchall()]

    def one(self, sql: str, args: tuple | list = ()) -> dict | None:
        with self.lock:
            r = self.conn.execute(sql, args).fetchone()
            return dict(r) if r else None

    def scalar(self, sql: str, args: tuple | list = ()):
        with self.lock:
            r = self.conn.execute(sql, args).fetchone()
            return r[0] if r else None

    def run(self, sql: str, args: tuple | list = ()) -> int:
        with self.lock:
            cur = self.conn.execute(sql, args)
            return cur.lastrowid

    def tx(self):
        return _Tx(self)

    def log(self, action: str, detail: str = "") -> None:
        self.run("INSERT INTO activity(action, detail) VALUES (?, ?)", (action, detail))

    def close(self) -> None:
        with self.lock:
            self.conn.close()


class _Tx:
    def __init__(self, db: Database):
        self.db = db

    def __enter__(self):
        self.db.lock.acquire()
        self.db.conn.execute("BEGIN")
        return self.db

    def __exit__(self, exc_type, exc, tb):
        try:
            self.db.conn.execute("ROLLBACK" if exc_type else "COMMIT")
        finally:
            self.db.lock.release()
        return False
