# Architecture

```
┌──────────── Tauri 2 window (WebView2, no native frame) ────────────┐
│  React UI ──invoke("engine_call",{method,params})──► Rust shell     │
│                                                       │ stdin/stdout │
│                                                       ▼ JSON lines   │
│                                       Python engine sidecar          │
│                                       (frozen one-folder build)      │
│                                               │                      │
│                                               ▼                      │
│                                        SQLite  <data>/unisched.db    │
└─────────────────────────────────────────────────────────────────────┘
```

## Processes

- **Rust shell** (`app/src-tauri/src/engine.rs`):
  - Starts `engine/unisched-engine(.exe) --stdio --data-dir <app data>`.
  - Writes one JSON request per line and matches replies by `id`. Requests time out after 300 s.
  - `engine_restart` restarts a crashed engine. The UI shows a recovery screen until it is back.
  - In development, `UNISCHED_ENGINE_PYTHON` runs `python -m unisched` instead of the frozen build.
- **Python engine** (`engine/unisched`):
  - `rpc/server.py` maps method names (`staff.list`, `dist.auto`, `reports.export`, …) to service functions.
  - Each request runs on its own thread. Writes are serialised by the database lock.
  - `--web HOST:PORT` serves the same RPC over HTTP plus the built UI. It refuses non-loopback hosts. This mode is for development and running without an installer.

## Data model (`db/schema.py`)

| Table | Purpose |
|---|---|
| `staff` | name, role (`head`/`rapporteur`/`employee`/`teacher`), specialty, `exempt` + reason, `ground_only`, phone, notes |
| `locations` | a place that holds halls |
| `halls` | name, `location_id`, `floor` (0 = ground, −3…30), `proctors_needed` (0–12), position |
| `hall_rows` | ordered rows: kind (`stage`/`subject`/`specialty`/`empty`), label, seats |
| `assignments` | `UNIQUE(staff_id)` (nobody is in two halls) and `UNIQUE(hall_id, slot)` |
| `activity` | an action log |
| `kv` | settings (report branding, …) |

Migrations are applied in order using `PRAGMA user_version`.

## Rules the engine guarantees (`services/distribution.py`)

1. An exempt person is never assigned. Marking someone exempt removes them from their hall.
2. A ground-floor-only person (for example pregnancy or a disability) is assigned only to halls on floor 0:
   - Manual `assign` refuses an upstairs hall with `ground_only`.
   - `auto` fills ground-floor slots with these people first.
   - A swap never moves them upstairs.
   - Changing a hall's floor, or a person's flag, unassigns anyone it would break.
3. Nobody is in two halls. This is enforced by the database constraint.
4. A hall never has more invigilators than `proctors_needed`. Lowering that number trims the extra slots.

`auto` fills slots interleaved by slot number, so every hall gets its first invigilator before any hall gets a second. It works through the roles in order teacher → employee → rapporteur → head. Order is shuffled within each role, and it avoids putting a person in a hall that seats their own subject or specialty when someone else fits.

## Reports (`services/reports.py`)

- **PDF:** reportlab with IBM Plex Sans Arabic. Arabic is shaped with `arabic-reshaper` and reordered with `python-bidi`. Lines are wrapped in logical order before reordering.
- **Word:** python-docx with RTL sections, paragraphs and tables. Child elements are put back into schema order so Word opens the file without repair.
- **Preview:** PNG pages rendered with pypdfium2.
- **Excel:** openpyxl.
- Branding settings are stored in `kv['report']`. Logos are stored under `<data>/branding/`.

## UI (`app/src`)

- `lib/engine.ts`: `api.*`, a typed wrapper over `engine_call`, or `/rpc` in the browser.
- `lib/i18n.ts`: a typed Arabic/English dictionary. A missing key is a type error.
- `components/ui`: every control is custom, with no native select, checkbox, range, tooltip, dialog or context menu.
- `components/shell`: custom title bar, top bar / side bar / auto-hide navigation, command palette, shortcuts.
