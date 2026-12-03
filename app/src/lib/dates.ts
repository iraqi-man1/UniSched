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

/** "13:05" → { h: 1, m: 5, pm: true } (12-hour clock) */
export const to12 = (t: string) => {
  const [H, M] = t.split(":").map(Number);
  return { h: H % 12 || 12, m: M, pm: H >= 12 };
};
/** 12-hour clock back to "HH:MM" */
export const from12 = (h: number, m: number, pm: boolean) =>
  `${String((h % 12) + (pm ? 12 : 0)).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
const suffix = (pm: boolean, lang: string) => (lang === "ar" ? (pm ? "م" : "ص") : pm ? "PM" : "AM");
// the clock figures are isolated left-to-right, so "9:00–10:30" never turns round in Arabic text
const LTR = (x: string) => `\u2066${x}\u2069`;
const clock = (t: string) => { const { h, m } = to12(t); return `${h}:${String(m).padStart(2, "0")}`; };
/** "13:05" → "1:05 م" / "1:05 PM" */
export const time12 = (t: string, lang: string) => (t ? `${LTR(clock(t))} ${suffix(to12(t).pm, lang)}` : "");
/** "8:30–10:30 ص", "11:30 ص – 1:30 م", "8:30 ص", or "" */
export const hoursText = (s: { start_time?: string; end_time?: string }, lang: string) => {
  if (!s.start_time) return "";
  if (!s.end_time) return time12(s.start_time, lang);
  const a = to12(s.start_time), b = to12(s.end_time);
  return a.pm === b.pm ? `${LTR(`${clock(s.start_time)}–${clock(s.end_time)}`)} ${suffix(b.pm, lang)}`
    : `${time12(s.start_time, lang)} – ${time12(s.end_time, lang)}`;
};

const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const hhmm = (n: number) => `${String(Math.floor(n / 60) % 24).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
/** the same length of time, starting at `from` */
export const shiftHours = (start: string, end: string, from: string) =>
  start && end && from ? hhmm(mins(from) + (mins(end) - mins(start))) : "";
export const isEvening = (t: string) => !!t && mins(t) >= 12 * 60;

/** The usual hours for a new session on `day`: right after the last session that day (as long as it),
 *  or, on a day with none yet, the hours of the exam's first session. */
export function suggestHours(day: string, sessions: { id: number; day: string; period: Period; start_time: string; end_time: string }[], skip?: number) {
  const others = sessions.filter((x) => x.id !== skip);
  const same = others.filter((x) => x.day === day);
  const timed = same.filter((x) => x.start_time && x.end_time).sort((a, b) => mins(a.end_time) - mins(b.end_time));
  if (timed.length) {
    const last = timed[timed.length - 1];
    const start = last.end_time, end = shiftHours(last.start_time, last.end_time, start);
    return { start, end: end > start ? end : "", period: (isEvening(start) ? "evening" : "morning") as Period, full: false };
  }
  if (same.length) {
    // sessions without hours: the other half of the day, or nothing left that day
    const has = (p: Period) => same.some((x) => x.period === p);
    return { start: "", end: "", period: (has("morning") ? "evening" : "morning") as Period, full: has("morning") && has("evening") };
  }
  const first = others.filter((x) => x.start_time && x.end_time).sort((a, b) => a.day.localeCompare(b.day) || mins(a.start_time) - mins(b.start_time))[0];
  return first ? { start: first.start_time, end: first.end_time, period: (isEvening(first.start_time) ? "evening" : "morning") as Period, full: false }
    : { start: "", end: "", period: "morning" as Period, full: false };
}
