import { advanceWeek } from "./actions";
import { PAST_WEEKS_KEPT, type CadenceData, type PastWeek } from "./model";

// Dated weeks (JP, 2026-12-16): "This week" and "Next week" with their dates, in place of
// Week 1 and Week 2. Days are local dates written YYYY-MM-DD, so a week never shifts with the hour.

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (iso: string): Date => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** the Monday of the week holding `now`, YYYY-MM-DD */
export const mondayOf = (now: Date): string => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toIso(d);
};

export const addDays = (iso: string, n: number): string => {
  const d = fromIso(iso);
  d.setDate(d.getDate() + n);
  return toIso(d);
};

/** whole weeks from Monday `a` to Monday `b` (negative when b is earlier) */
export const weeksBetween = (a: string, b: string): number =>
  Math.round((fromIso(b).getTime() - fromIso(a).getTime()) / (7 * 24 * 3600 * 1000));

const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  fr: ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."],
};

/** "Dec 14 to 20", "Dec 28 to Jan 3"; French "14 au 20 déc.", "28 déc. au 3 janv." */
export const weekRange = (start: string, lang: "en" | "fr"): string => {
  const a = fromIso(start);
  const b = fromIso(addDays(start, 6));
  const mo = MONTHS[lang];
  const same = a.getMonth() === b.getMonth();
  if (lang === "fr")
    return same
      ? `${a.getDate()} au ${b.getDate()} ${mo[b.getMonth()]}`
      : `${a.getDate()} ${mo[a.getMonth()]} au ${b.getDate()} ${mo[b.getMonth()]}`;
  return same
    ? `${mo[a.getMonth()]} ${a.getDate()} to ${b.getDate()}`
    : `${mo[a.getMonth()]} ${a.getDate()} to ${mo[b.getMonth()]} ${b.getDate()}`;
};

/** "Mon 21" style day heads for a dated week: the date of each day, Mon = 0 */
export const dayDate = (start: string, day: number): number => fromIso(addDays(start, day)).getDate();

/**
 * The week a Monday passed: this week goes into the past (read-only, newest first, the last 12
 * kept), next week becomes this week and the week after starts empty, as Roll forward did
 * (streaks, tasks back to their list). Several Mondays passed: once per week. Undated data takes
 * the current Monday without moving. Nothing to do: the same object back.
 */
export const catchUpWeeks = (data: CadenceData, now: Date): CadenceData => {
  const today = mondayOf(now);
  const { weekOf } = data.calendar;
  if (weekOf === null) return { ...data, calendar: { ...data.calendar, weekOf: today } };
  const n = weeksBetween(weekOf, today);
  if (n <= 0) return data;
  let d = data;
  let start = weekOf;
  // past a year away there's nothing left to move: the weeks are empty after two steps
  for (let i = 0; i < Math.min(n, 60); i++) {
    const ended: PastWeek[] = d.weeks[0].length > 0 ? [{ start, blocks: d.weeks[0] }] : [];
    d = advanceWeek(d);
    d = { ...d, calendar: { weekOf: start, past: [...ended, ...d.calendar.past].slice(0, PAST_WEEKS_KEPT) } };
    start = addDays(start, 7);
  }
  return { ...d, calendar: { ...d.calendar, weekOf: today } };
};

/** a week about to move, so its review can be shown once it has (the same test catchUpWeeks uses) */
export const weekWillMove = (data: CadenceData, now: Date): boolean =>
  data.calendar.weekOf !== null && weeksBetween(data.calendar.weekOf, mondayOf(now)) > 0;
