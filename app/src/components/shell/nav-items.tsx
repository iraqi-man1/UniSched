import { Building2, FileText, LayoutDashboard, RefreshCw, Settings, Shuffle, Users } from "lucide-react";
import type { ComponentType } from "react";
import type { PageId } from "../../lib/router";

export const PAGE_ICONS: Record<PageId, ComponentType<{ className?: string; strokeWidth?: number }>> = {
  dashboard: LayoutDashboard,
  staff: Users,
  halls: Building2,
  distribution: Shuffle,
  reports: FileText,
  settings: Settings,
  updates: RefreshCw,
};
