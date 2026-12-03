import { useEffect, useState } from "react";

export type PageId = "dashboard" | "staff" | "halls" | "students" | "exams" | "distribution" | "reports" | "stats" | "settings" | "updates";
export const PAGES: PageId[] = ["dashboard", "staff", "halls", "students", "exams", "distribution", "reports", "stats", "settings", "updates"];

export interface Route { page: PageId; id?: string }

function parse(): Route {
  const [, page, id] = (location.hash || "#/dashboard").split("/");
  return { page: (PAGES as string[]).includes(page) ? (page as PageId) : "dashboard", id };
}

export function navigate(page: PageId, id?: string | number) {
  const next = `#/${page}${id !== undefined ? `/${id}` : ""}`;
  if (location.hash !== next) location.hash = next;
}

export function useRoute() {
  const [r, setR] = useState<Route>(parse);
  useEffect(() => {
    const on = () => setR(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return r;
}
