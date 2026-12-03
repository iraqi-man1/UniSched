import { isTauri } from "./utils";
import type {
  DistRules, Absence, ExamInfo, Period, SessionState, Stats,
  Assignment, Candidate, Dashboard, DistSummary, DownloadStatus, Hall, HallRow, Location, ReportKind,
  ReportSettings, Role, SearchHit, Staff, UpdateInfo, ProctorRule, ProctorTier, Cohort, Plan, PlanInput, SeatingRules, TimetableEntry, TimetableDay, TimetableProblem,
} from "./types";

export class EngineError extends Error {
  constructor(public code: string, message: string, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

type Listener = (down: boolean, detail?: string) => void;
const listeners = new Set<Listener>();
export const onEngineState = (fn: Listener) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const setDown = (down: boolean, detail?: string) => listeners.forEach((l) => l(down, detail));

let seq = 0;
export async function call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  let reply: { result?: T; error?: { code: string; message: string; data?: Record<string, unknown> } };
  try {
    if (isTauri()) {
      const { invoke } = await import("@tauri-apps/api/core");
      reply = await invoke("engine_call", { method, params });
    } else {
      const r = await fetch("/rpc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: ++seq, method, params }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      reply = await r.json();
    }
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    setDown(true, detail);
    throw new EngineError("engine_down", detail);
  }
  if (reply.error) throw new EngineError(reply.error.code, reply.error.message, reply.error.data ?? {});
  return reply.result as T;
}

export async function restartEngine() {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("engine_restart");
  }
  await call("app.ping");
  setDown(false);
}

type Exported = { path?: string; file_name: string; bytes: number; base64?: string };

export const api = {
  ping: () => call<{ ok: boolean; version: string }>("app.ping"),
  dashboard: () => call<Dashboard>("app.dashboard"),
  navBadges: () => call<Record<string, number>>("app.navBadges"),
  search: (query: string) => call<SearchHit[]>("app.search", { query }),
  systemInfo: () => call<Record<string, string | boolean>>("app.systemInfo"),

  staff: {
    list: (p: { query?: string; role?: Role | ""; status?: string } = {}) => call<Staff[]>("staff.list", p),
    create: (data: Partial<Staff>) => call<Staff>("staff.create", { data }),
    update: (id: number, data: Partial<Staff>) => call<Staff>("staff.update", { id, data }),
    setExempt: (ids: number[], exempt: boolean, reason = "") =>
      call<{ changed: number; unassigned: number }>("staff.setExempt", { ids, exempt, reason }),
    delete: (ids: number[]) => call<{ deleted: number; snapshot: unknown[] }>("staff.delete", { ids }),
    restore: (snapshot: unknown[]) => call<{ restored: number }>("staff.restore", { snapshot }),
    import: (rows: Record<string, unknown>[]) =>
      call<{ added: number; skipped: { row: number; name: string; code: string }[] }>("staff.import", { rows }),
  },
  locations: {
    list: () => call<Location[]>("locations.list"),
    create: (name: string, notes = "") => call<Location>("locations.create", { name, notes }),
    update: (id: number, p: { name?: string; notes?: string }) => call<Location>("locations.update", { id, ...p }),
    delete: (id: number, delete_halls = false) =>
      call<{ deleted: number; halls_deleted: number }>("locations.delete", { id, delete_halls }),
    moveHalls: (hall_ids: number[], location_id: number | null) => call("locations.moveHalls", { hall_ids, location_id }),
    reorder: (ids: number[]) => call("locations.reorder", { ids }),
    setActive: (id: number, active: boolean) =>
      call<{ location: Location; freed: number; previous: Assignment[] }>("locations.setActive", { id, active }),
  },
  halls: {
    list: (location_id?: number) => call<Hall[]>("halls.list", location_id ? { location_id } : {}),
    get: (id: number) => call<Hall>("halls.get", { id }),
    create: (data: Partial<Hall>) => call<Hall>("halls.create", { data }),
    createMany: (p: { count: number; prefix?: string; proctors_needed?: number; rows?: HallRow[]; start?: number; location_id?: number | null; floor?: number }) =>
      call<{ created: number; ids: number[] }>("halls.createMany", p),
    update: (id: number, data: Partial<Hall>) => call<Hall>("halls.update", { id, data }),
    duplicate: (id: number) => call<Hall>("halls.duplicate", { id }),
    applyStructure: (source_id: number, target_ids: number[]) =>
      call<{ updated: number }>("halls.applyStructure", { source_id, target_ids }),
    reorder: (ids: number[]) => call("halls.reorder", { ids }),
    delete: (ids: number[]) => call<{ deleted: number; snapshot: unknown[] }>("halls.delete", { ids }),
    restore: (snapshot: unknown[]) => call("halls.restore", { snapshot }),
    suggestions: () => call<{ subject: string[]; specialty: string[]; stage: string[] }>("halls.suggestions"),
    setActive: (ids: number[], active: boolean) =>
      call<{ updated: number; freed: number; previous: Assignment[] }>("halls.setActive", { ids, active }),
    proctorRule: () => call<ProctorRule>("halls.proctorRule"),
    setProctorRule: (p: { enabled?: boolean; tiers?: ProctorTier[]; reset_manual?: boolean }) =>
      call<{ rule: ProctorRule; changed: number; freed: number; previous: Assignment[] }>("halls.setProctorRule", p),
    /** sectors in row order; their rows add up to the hall's rows */
    split: (id: number, sectors: { name: string; rows: number }[]) => call<{ ids: number[]; halls: Hall[] }>("halls.split", { id, sectors }),
    merge: (id: number) => call<{ hall: Hall; removed: number; freed: number }>("halls.merge", { id }),
    /** the open session seats this hall like the hall itself again */
    resetSeating: (id: number) => call<Hall>("halls.resetSeating", { id }),
  },
  students: {
    list: () => call<Cohort[]>("students.list"),
    save: (items: Cohort[]) => call<Cohort[]>("students.save", { items }),
  },
  planner: {
    preview: (p: PlanInput) => call<Plan>("planner.preview", { ...p }),
    previewDay: (p: Omit<PlanInput, "groups" | "shifts"> & { day: string }) => call<Plan>("planner.previewDay", { ...p }),
    applyDay: (p: Omit<PlanInput, "groups" | "shifts"> & { day: string }) =>
      call<SessionState & { planned: number[]; created: number; reused: number; unplaced: number }>("planner.applyDay", { ...p }),
    apply: (p: PlanInput & { day: string }) => call<SessionState & { planned: number[]; created: number; reused: number; unplaced: number }>("planner.apply", { ...p }),
  },
  timetable: {
    list: (day?: string) => call<TimetableEntry[]>("timetable.list", day ? { day } : {}),
    create: (data: Omit<TimetableEntry, "id" | "students">) => call<TimetableEntry>("timetable.create", { data }),
    update: (id: number, data: Omit<TimetableEntry, "id" | "students">) => call<TimetableEntry>("timetable.update", { id, data }),
    remove: (ids: number[]) => call<{ deleted: number; snapshot: unknown[] }>("timetable.delete", { ids }),
    restore: (snapshot: unknown[]) => call("timetable.restore", { snapshot }),
    import: (rows: Record<string, string>[], replace = false) =>
      call<{ added: number; skipped: { row: number; code: string; text: string }[] }>("timetable.import", { rows, replace }),
    days: () => call<TimetableDay[]>("timetable.days"),
    problems: () => call<TimetableProblem[]>("timetable.problems"),
    exportExcel: (p: { path?: string; lang?: string }) => call<Exported>("timetable.exportExcel", p),
  },
  seating: {
    rules: () => call<SeatingRules>("seating.rules"),
    setRules: (data: Partial<SeatingRules>) => call<SeatingRules>("seating.setRules", { data }),
  },
  dist: {
    summary: () => call<DistSummary>("dist.summary"),
    candidates: (hall_id?: number, query = "") => call<Candidate[]>("dist.candidates", { hall_id, query }),
    /** grow: a full hall takes one more invigilator (its count goes up by one) */
    assign: (hall_id: number, staff_id: number, slot?: number, move = false, grow = false) =>
      call<{ ok: boolean; slot: number; moved_from: string | null; grew_from: number | null }>("dist.assign", { hall_id, staff_id, slot, move, grow }),
    unassign: (staff_id: number) => call<{ previous: Assignment | null }>("dist.unassign", { staff_id }),
    auto: (p: { roles?: Role[]; keep_existing?: boolean; shuffle?: boolean; avoid_own_specialty?: boolean; location_ids?: number[] | null; fair?: boolean }) =>
      call<{ filled: number; unfilled: number; summary: DistSummary; previous: Assignment[] }>("dist.auto", p),
    rules: () => call<DistRules>("dist.rules"),
    setRules: (p: Partial<DistRules>) => call<{ rules: DistRules; removed: number; previous: Assignment[] }>("dist.setRules", p),
    setHead: (hall_id: number, staff_id: number | null) => call<{ previous: number | null }>("dist.setHead", { hall_id, staff_id }),
    /** absent in this session; the substitute takes the same place (none: the place is left open) */
    substitute: (staff_id: number, substitute_id: number | null, note = "") =>
      call<{ absence_id: number; hall: string }>("dist.substitute", { staff_id, substitute_id, note }),
    unsubstitute: (absence_id: number) => call("dist.unsubstitute", { absence_id }),
    absences: () => call<Absence[]>("dist.absences"),
    clear: (hall_ids?: number[]) => call<{ cleared: number; previous: Assignment[] }>("dist.clear", { hall_ids }),
    restore: (assignments: Assignment[]) => call("dist.restore", { assignments }),
  },
  sessions: {
    state: () => call<SessionState>("sessions.state"),
    create: (p: { day: string; period: Period; note?: string; copy_from?: number | null; start_time?: string; end_time?: string; hall_ids?: number[] }) => call<SessionState & { id: number }>("sessions.create", p),
    /** hall_ids: [] = every hall; invigilators of halls taken out come back in `previous` */
    update: (id: number, p: { day?: string; period?: Period; note?: string; start_time?: string; end_time?: string; hall_ids?: number[] }) =>
      call<SessionState & { freed?: number; previous?: Assignment[] }>("sessions.update", { id, ...p }),
    remove: (id: number) => call<SessionState>("sessions.delete", { id }),
    open: (id: number) => call<SessionState>("sessions.open", { id }),
    stats: (exam_id?: number) => call<Stats>("sessions.stats", { exam_id }),
    exportStats: (p: { exam_id?: number; path?: string; lang?: string }) => call<Exported>("sessions.exportStats", p),
  },
  exams: {
    list: () => call<ExamInfo[]>("exams.list"),
    create: (p: { name: string; copy_from?: number | null; copy_assignments?: boolean }) => call<SessionState & { id: number }>("exams.create", p),
    update: (id: number, p: { name?: string; notes?: string }) => call("exams.update", { id, ...p }),
    remove: (id: number) => call("exams.delete", { id }),
    open: (id: number) => call<SessionState>("exams.open", { id }),
  },
  reports: {
    settings: () => call<ReportSettings>("reports.settings"),
    save: (settings: Partial<ReportSettings>) => call<ReportSettings>("reports.saveSettings", { settings }),
    reset: () => call<ReportSettings>("reports.resetSettings"),
    setLogo: (slot: "logo" | "logo2", data: string | null) => call<ReportSettings>("reports.setLogo", { slot, data }),
    preview: (kind: ReportKind, settings?: Partial<ReportSettings>, max_pages = 6) =>
      call<{ pages: string[]; total: number }>("reports.preview", { kind, settings, max_pages }),
    export: (kind: ReportKind, format: "pdf" | "docx", path?: string) => call<Exported>("reports.export", { kind, format, path }),
    exportExcel: (path?: string) => call<Exported>("reports.exportExcel", { path }),
  },
  data: {
    backup: (path?: string) => call<Exported>("data.backup", { path }),
    restore: (p: { path?: string; data?: string }) => call<{ ok: boolean; safety_copy: string }>("data.restore", p),
    activity: (limit = 100) => call<{ id: number; at: string; action: string; detail: string }[]>("data.activity", { limit }),
    reset: () => call<{ ok: boolean; safety_copy: string }>("data.reset"),
  },
  demo: () => call<{ staff: number; halls: number; filled: number }>("demo.load"),
  updates: {
    check: (force = false) => call<UpdateInfo>("updates.check", { force }),
    download: (version?: string) => call<DownloadStatus>("updates.download", { version }),
    status: () => call<DownloadStatus>("updates.status"),
    cancel: () => call("updates.cancel"),
  },
};
