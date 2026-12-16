// Block reminders (JP, 2026-12-16, from the "Optional block notifications" plan and the wireframes'
// reminder row): a block can send a note before it starts. `Block.remind` is the minutes before the
// start (0 = at the start); absent means no reminder, which is how every new block starts.
// A reminder goes once per block, never for a ticked block, and never for one already past.
import { addDays, mondayOf } from "./balancedWeeks";
import type { Block, Weeks } from "./model";

/** The timing chips, in minutes before the start: At start, 5, 10, 15, 30 min, 1 hour (then Other). */
export const REMIND_PRESETS: readonly number[] = [0, 5, 10, 15, 30, 60];
/** What the switch turns on. */
export const DEFAULT_REMIND = 15;

/** When the note goes out: the block's start in week `week` (0 this week, 1 next) less `remind`. */
export function remindAt(b: Pick<Block, "day" | "start">, remind: number, week: 0 | 1, now: Date): Date {
  const day = addDays(mondayOf(now), week * 7 + b.day);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, b.start - remind);
}

export type Due = { block: Block; week: 0 | 1; at: number };

/** Every reminder still to come, soonest first: blocks with a reminder, not ticked, note not yet due. */
export function upcomingReminders(weeks: Weeks, now: Date): Due[] {
  const out: Due[] = [];
  for (const week of [0, 1] as const)
    for (const b of weeks[week]) {
      if (b.remind === undefined || b.done) continue;
      const at = +remindAt(b, b.remind, week, now);
      if (at > +now) out.push({ block: b, week, at });
    }
  return out.sort((a, b) => a.at - b.at);
}

/** The reminders whose time came in (since, now]: what a check every few seconds sends. */
export function dueBetween(weeks: Weeks, since: Date, now: Date): Due[] {
  return upcomingReminders(weeks, since).filter((d) => d.at <= +now);
}

/** How many blocks this week still have a reminder to come (Settings: "3 blocks remind you this week"). */
export const remindersThisWeek = (weeks: Weeks, now: Date): number =>
  upcomingReminders(weeks, now).filter((d) => d.week === 0).length;

/** Minutes typed in "Other": whole minutes from 0 to a day. */
export const clampRemind = (n: number): number => (Number.isFinite(n) ? Math.min(24 * 60, Math.max(0, Math.round(n))) : DEFAULT_REMIND);
