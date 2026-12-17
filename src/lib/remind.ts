// Block reminders: when a block's reminder is due as a real moment, and what it says.
// Week 0 is this calendar week, week 1 the next. The moment is built from local year/month/day
// and the Date constructor, never epoch milliseconds, so it stays on the wall clock across a
// daylight-saving change; the constructor also carries a negative minute count into the day before.
import type { WeekIndex } from "./actions";
import { addDays, mondayOf } from "./balancedWeeks";
import { blockWho } from "./blockAria";
import type { Block, CadenceData, Category } from "./model";
import { fmtDur } from "./time";
import { LIB_EN, type LibWords } from "./words";

export type Reminder = { blockId: string; at: Date; title: string; body: string };

/** Minutes before the start offered as choices; 0 is at the start. */
export const REMIND_PRESETS: readonly number[] = [0, 5, 10, 15, 30, 60];

export const remindAt = (b: Pick<Block, "day" | "start" | "remind">, week: WeekIndex, now: Date): Date | null => {
  if (b.remind === undefined) return null;
  const d = addDays(mondayOf(now), week * 7 + b.day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, b.start - b.remind);
};

// an hour or more is written the app's one way ("1h", "1.5h"); less is the minutes a person types
const lead = (mins: number, w: LibWords): string => (mins < 60 ? w.remind.minutes(mins) : fmtDur(mins, w.lang));

export const remindLabel = (mins: number, w: LibWords = LIB_EN): string =>
  mins === 0 ? w.remind.atStart : w.remind.before(lead(mins, w));

export const remindText = (
  b: Pick<Block, "catIds" | "buffer" | "label" | "remind">,
  cats: readonly Category[],
  w: LibWords = LIB_EN,
): { title: string; body: string } => {
  const title = b.label || blockWho(b, cats, w);
  const mins = b.remind ?? 0;
  return { title, body: mins === 0 ? w.remind.startsNow(title) : w.remind.startsIn(title, lead(mins, w)) };
};

export const dueReminders = (data: CadenceData, now: Date, w: LibWords = LIB_EN): Reminder[] => {
  const out: Reminder[] = [];
  for (const week of [0, 1] as const)
    for (const b of data.weeks[week]) {
      if (b.done) continue;
      const at = remindAt(b, week, now);
      if (at && at >= now) out.push({ blockId: b.id, at, ...remindText(b, data.cats, w) });
    }
  return out;
};
