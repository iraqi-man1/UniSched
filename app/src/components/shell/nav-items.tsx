import { BarChart3, Building2, CalendarDays, FileText, GraduationCap, LayoutDashboard, RefreshCw, Settings, Shuffle, Users } from "lucide-react";
import type { ComponentType } from "react";
import type { PageId } from "../../lib/router";

export const PAGE_ICONS: Record<PageId, ComponentType<{ className?: string; strokeWidth?: number }>> = {
  dashboard: LayoutDashboard,
  staff: Users,
  halls: Building2,
  students: GraduationCap,
  exams: CalendarDays,
  distribution: Shuffle,
  reports: FileText,
  stats: BarChart3,
  settings: Settings,
  updates: RefreshCw,
};
