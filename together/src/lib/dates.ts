/** Calendar dates are "YYYY-MM-DD" strings; arithmetic is done in UTC so no timezone or DST can shift a day. */
export type ISODate = string;
const DAY = 86_400_000;
const toMs = (d: ISODate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fromMs = (ms: number): ISODate => new Date(ms).toISOString().slice(0, 10);

export const addDays = (d: ISODate, n: number): ISODate => fromMs(toMs(d) + n * DAY);
export const diffDays = (from: ISODate, to: ISODate) => Math.round((toMs(to) - toMs(from)) / DAY);
export const daysInMonth = (d: ISODate) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate();
export const monthStart = (d: ISODate): ISODate => d.slice(0, 7) + "-01";
export const monthEnd = (d: ISODate): ISODate => d.slice(0, 7) + "-" + String(daysInMonth(d)).padStart(2, "0");
export const dayOfWeek = (d: ISODate) => new Date(toMs(d)).getUTCDay();
/** Adds months, clamping to the last day (Jan 31 + 1 = Feb 28). Pass `day` to keep an original anchor day. */
export function addMonths(d: ISODate, n: number, day = +d.slice(8, 10)): ISODate {
  const y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n;
  const first = fromMs(Date.UTC(y, m, 1));
  return first.slice(0, 8) + String(Math.min(day, daysInMonth(first))).padStart(2, "0");
}
export const monthsBetween = (a: ISODate, b: ISODate) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
export const isISODate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toMs(s)) && fromMs(toMs(s)) === s;

export function todayIn(timezone: string, now = new Date()): ISODate {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now); }
  catch { return now.toISOString().slice(0, 10); }
}
export function clockIn(timezone: string, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value]));
  return +p.hour * 60 + +p.minute;
}
const f = (o: Intl.DateTimeFormatOptions) => { const x = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }); return (d: ISODate) => x.format(new Date(toMs(d))); };
export const fmtDay = f({ month: "short", day: "numeric" });
export const fmtDayYear = f({ month: "short", day: "numeric", year: "numeric" });
export const fmtWeekday = f({ weekday: "short" });
export const fmtWeekdayLong = f({ weekday: "long" });
export const fmtMonth = f({ month: "long", year: "numeric" });
export const fmtMonthShort = f({ month: "short" });
export function relativeDay(d: ISODate, today: ISODate) {
  const n = diffDays(today, d);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 1 && n < 7 ? `on ${fmtWeekdayLong(d)}` : `on ${fmtDay(d)}`;
}
