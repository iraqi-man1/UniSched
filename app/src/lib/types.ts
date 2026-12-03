export type Role = "head" | "rapporteur" | "employee" | "teacher";
export const ROLES: Role[] = ["teacher", "employee", "rapporteur", "head"];

export interface Staff {
  id: number;
  name: string;
  role: Role;
  specialty: string;
  exempt: boolean;
  exempt_reason: string;
  ground_only: boolean;
  phone: string;
  notes: string;
  hall_id: number | null;
  hall_name: string | null;
  slot: number | null;
  created_at: string;
}

export type RowKind = "stage" | "subject" | "specialty" | "empty" | "mixed";
/** a group of students: a department (or subject) and a stage, either may be empty */
export interface SeatGroup { specialty: string; stage: string; subject?: string }
export type MixRule = "allow" | "forbid" | "auto";
export interface HallRow { id?: number; idx?: number; kind: RowKind; label: string; seats: number; stage?: string;
  /** seated seat by seat for this session (front to back) */
  seq?: (SeatGroup | null)[] | null }
export interface Proctor { slot: number; id: number; name: string; role: Role; specialty: string; ground_only: boolean; head: boolean }

export interface Hall {
  id: number;
  name: string;
  location_id: number | null;
  location_name: string | null;
  floor: number;
  proctors_needed: number;
  notes: string;
  position: number;
  rows: HallRow[];
  proctors: Proctor[];
  seats: number;
  /** switched on for this exam */
  active: boolean;
  location_active: boolean;
  /** the open session uses it */
  in_session: boolean;
  /** the invigilator count follows the number of students (when that rule is on) */
  proctors_auto: boolean;
  /** a sector of a split hall: the hall it came from, and that hall's name */
  group_id: number | null;
  group_name: string;
  /** takes part in the exam: the hall and its location are on, and the open session uses it */
  live: boolean;
  /** the open session seats this hall its own way (from the planner) */
  own_seating: boolean;
  /** this hall's own setting for one specialty's stages side by side ("" = the general one) */
  mix_stages: "" | MixRule;
  mix_rule: MixRule;
  mixed: boolean;
  /** a department's own hall: filled with its students first ("" = for everyone) */
  department: string;
}

export interface TimetableEntry { id: number; day: string; start_time: string; end_time: string; department: string; stage: string; subject: string; students: number }
export interface TimetableBlock { start_time: string; end_time: string; exams: TimetableEntry[]; students: number }
export interface TimetableDay { day: string; blocks: TimetableBlock[] }
export type TimetableProblem =
  | { code: "double"; day: string; group: string; ids: number[]; a: string; b: string }
  | { code: "no_students"; day: string; group: string; ids: number[] }
  | { code: "short"; day: string; start_time: string; end_time: string; students: number; seats: number; ids: number[] };

export interface Cohort { id?: number; department: string; stage: string; students: number }
export type SeatMode = "seat" | "row";
export interface SeatingRules { mix: MixRule; side: boolean; front: boolean; same_stage: boolean; mode: SeatMode }
export interface PlanGroup extends SeatGroup { name: string; students: number; shift: number | null }
export interface PlanHall {
  id: number; name: string; location_name: string | null; grid: (number | null)[][]; capacity: number;
  students: number; counts: Record<string, number>; rule: MixRule; mixed: boolean; clashes: number;
}
export interface PlanShift { start_time: string; end_time: string; counts: Record<string, number>; halls: PlanHall[]; students: number; unplaced: Record<string, number> }
export interface Plan {
  day?: string; blocks?: TimetableBlock[];
  groups: PlanGroup[]; shifts: PlanShift[]; options: SeatingRules; seats: number; students: number; unplaced: number; clashes: number;
  halls: { id: number; name: string; location_name: string | null; capacity: number; rule: MixRule }[];
}
export interface PlanInput {
  groups: { department: string; stage: string; students: number; shift?: number | null }[];
  shifts: { start_time: string; end_time: string }[];
  hall_ids?: number[] | null; options?: Partial<SeatingRules> & { random?: boolean };
  hall_rules?: Record<number, MixRule>; seed?: number;
}

export interface Location {
  id: number; name: string; notes: string; position: number;
  halls: number; active_halls: number; needed: number; filled: number; seats: number;
  active: boolean;
}

export interface DistSummary {
  needed: number; filled: number; open: number; available: number; free: number;
  incomplete_halls: number; inactive_halls: number; shortfall: number;
  /** switched on, but the open session does not use them */
  outside_session: number; halls_on: number;
}

export interface DistRules { strict_specialty: boolean }

export interface Candidate {
  id: number; name: string; role: Role; specialty: string;
  hall_id: number | null; hall_name: string | null; slot: number | null; own_specialty: boolean;
  ground_only: boolean; floor_blocked: boolean; specialty_blocked: boolean;
  /** duties in this exam so far, and whether they invigilate in the other session of this day */
  duties: number;
  /** other sessions they invigilate that day */
  same_day: number;
  /** hours of an overlapping session they are in: cannot be picked */
  clash: string | null;
}

export interface Assignment { hall_id: number; staff_id: number; slot: number; head?: number | boolean }

export interface Dashboard {
  staff: number; exempt: number; roles: Record<Role, number>; halls: number; locations: number; seats: number;
  distribution: DistSummary;
  hall_fill: { id: number; name: string; proctors_needed: number; location_name: string | null; filled: number }[];
  recent: { at: string; action: string; detail: string }[];
  inactive_halls: number;
  empty: boolean;
}

export interface Signature { title: string; name: string }
export interface ReportSettings {
  lang: "ar" | "en";
  header_right: string[];
  header_left: string[];
  title: string;
  subtitle: string;
  date_text: string;
  notes: string;
  signatures: Signature[];
  orientation: "portrait" | "landscape";
  group_by_location: boolean;
  show_structure: boolean;
  show_seats: boolean;
  show_roles: boolean;
  sign_column: boolean;
  page_numbers: boolean;
  font_size: number;
  accent: string;
  staff_filter: "all" | "available" | "exempt" | "assigned";
  logo_position: "center" | "right" | "left";
  show_session: boolean;
  logos: { logo?: string; logo2?: string };
}
export type ReportKind = "distribution" | "cards" | "staff";

export interface Release {
  version: string; name: string; date: string; notes: string; url: string;
  setup: { name: string; url: string; size: number } | null; sums: string | null;
}
export interface UpdateInfo {
  current: string; latest: Release | null; releases: Release[]; available: boolean; page: string; checked_at: number;
}
export interface DownloadStatus {
  state: "idle" | "downloading" | "verifying" | "ready" | "error";
  done?: number; total?: number; version?: string; file?: string;
  error?: { code: string; message: string; data?: Record<string, unknown> };
}
export interface SearchHit { type: "staff" | "hall"; id: number; title: string; hint: string }

export type Period = "morning" | "evening";
export interface Session { id: number; exam_id: number; day: string; period: Period; note: string;
  start_time: string; end_time: string; current: boolean; filled: number; absences: number;
  /** the halls it uses; empty: all of them */
  hall_ids: number[];
  /** places in the halls it uses */
  needed: number }
export interface Exam { id: number; name: string; notes: string }
export interface SessionState { session: Session; sessions: Session[]; exam: Exam; needed: number }
export interface ExamInfo extends Exam {
  created_at: string; current: boolean; sessions: number; first_day: string | null; last_day: string | null; duties: number; people: number;
}
export interface Absence {
  id: number; staff_id: number; name: string; hall_id: number | null; hall_name: string | null; slot: number;
  substitute_id: number | null; substitute_name: string | null; note: string; at: string;
}
export interface StatPerson {
  id: number; name: string; role: Role; specialty: string; exempt: boolean;
  duties: number; heads: number; absences: number; substitutions: number;
  sessions: { session_id: number; day: string; period: Period; start_time: string; end_time: string; hall: string; head: boolean }[];
}
export interface Stats { exam: Exam | null; sessions: number; people: StatPerson[]; total: number; min: number; max: number; average: number }

export interface ProctorTier { from: number; n: number }
export interface ProctorRule { enabled: boolean; tiers: ProctorTier[] }
