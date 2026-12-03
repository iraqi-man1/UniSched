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

export type RowKind = "stage" | "subject" | "specialty" | "empty";
export interface HallRow { id?: number; idx?: number; kind: RowKind; label: string; seats: number }
export interface Proctor { slot: number; id: number; name: string; role: Role; specialty: string; ground_only: boolean }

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
  /** takes part in the exam: the hall and its location are both on */
  live: boolean;
}

export interface Location {
  id: number; name: string; notes: string; position: number;
  halls: number; active_halls: number; needed: number; filled: number; seats: number;
  active: boolean;
}

export interface DistSummary {
  needed: number; filled: number; open: number; available: number; free: number;
  incomplete_halls: number; inactive_halls: number; shortfall: number;
}

export interface DistRules { strict_specialty: boolean }

export interface Candidate {
  id: number; name: string; role: Role; specialty: string;
  hall_id: number | null; hall_name: string | null; slot: number | null; own_specialty: boolean;
  ground_only: boolean; floor_blocked: boolean; specialty_blocked: boolean;
}

export interface Assignment { hall_id: number; staff_id: number; slot: number }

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
