/** Day names and month names for the exam days. Days are ISO strings (YYYY-MM-DD), local time. */
import type { Period } from "./types";

const WD = {
  ar: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
};
// as used in Iraq
const MONTHS = {
  ar: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
type Lang = "ar" | "en";

export const parseDay = (iso: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
};
export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = () => isoDay(new Date());
export const addDays = (iso: string, n: number) => {
  const d = parseDay(iso) ?? new Date();
  d.setDate(d.getDate() + n);
  return isoDay(d);
};

export const weekday = (iso: string, lang: Lang) => { const d = parseDay(iso); return d ? WD[lang][d.getDay()] : ""; };
export const weekdayShort = (i: number, lang: Lang) => (lang === "ar" ? WD.ar[i].replace("ال", "") : WD.en[i].slice(0, 3));
export const monthName = (m: number, lang: Lang) => MONTHS[lang][m];

/** "الأحد 6 كانون الأول" (with the year when asked) */
export function dayLabel(iso: string, lang: Lang, year = false): string {
  const d = parseDay(iso);
  if (!d) return "";
  return `${WD[lang][d.getDay()]} ${d.getDate()} ${MONTHS[lang][d.getMonth()]}${year ? ` ${d.getFullYear()}` : ""}`;
}
/** "6/12" */
export function dayShort(iso: string): string {
  const d = parseDay(iso);
  return d ? `${d.getDate()}/${d.getMonth() + 1}` : "";
}
export const periodKey = (p: Period) => (p === "morning" ? "ses.morning" : "ses.evening") as "ses.morning" | "ses.evening";

/** "09:00–10:30", "09:00", or "" */
export const hoursText = (s: { start_time?: string; end_time?: string }) =>
  s.start_time ? (s.end_time ? `${s.start_time}–${s.end_time}` : s.start_time) : "";

const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const hhmm = (n: number) => `${String(Math.floor(n / 60) % 24).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
/** the same length of time, starting at `from` */
export const shiftHours = (start: string, end: string, from: string) =>
  start && end && from ? hhmm(mins(from) + (mins(end) - mins(start))) : "";
export const isEvening = (t: string) => !!t && mins(t) >= 12 * 60;
