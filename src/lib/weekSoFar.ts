// "This week so far" above the grid (JP, 2026-12-16), in place of the season's count, which now
// lives in Stats only. A count of balanced weeks can sit at 0 for weeks and read as failure; this
// one starts fresh every Monday and asks only whether each area is on pace for the week.
//
// An area is on track when its ticked time so far keeps its guardrail at the pace of the week:
// floors (and a range's low end) are pro-rated by the whole days already behind (today is never
// expected until it's over, so Monday always opens with every area on track), ceilings (and
// a range's top) are not, since going past a ceiling early is already past it. Same rules as
// balanced weeks (`BalanceRules`), so a week whose areas all stay on track ends balanced.
import { limitKept, mondayOf, tickedMins, type BalanceRules } from "./balancedWeeks";
import type { Limit } from "./guardrail";
import type { Category, HistoryEntry } from "./model";

export type AreaPace = { id: string; name: string; color: string; onTrack: boolean };
export type WeekSoFar = { areas: AreaPace[]; onTrack: number; total: number; daysLeft: number };

/** Whole days of the week behind `now` (today not counted), from 0 on Monday to 6 on Sunday. */
export const daysBehind = (now: Date): number => (now.getDay() + 6) % 7;

/** The guardrail scaled to the share of the week gone by: low ends shrink, top ends stay. */
export function paceLimit(l: Limit, share: number): Limit {
  if (l.kind === "floor") return { kind: "floor", min: l.min * share };
  if (l.kind === "ceiling") return l;
  return { kind: "range", min: l.min * share, max: l.max };
}

export function weekSoFar(
  cats: readonly Category[],
  history: readonly HistoryEntry[],
  now: Date,
  rules: BalanceRules,
): WeekSoFar {
  const behind = daysBehind(now);
  const share = behind / 7;
  const ticked = tickedMins(history, mondayOf(now));
  const areas = cats.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
    onTrack: limitKept(paceLimit(c.limit, share), ticked.get(c.id) ?? 0, rules),
  }));
  // whole days still ahead, today included
  const daysLeft = 7 - behind;
  return { areas, onTrack: areas.filter((a) => a.onTrack).length, total: areas.length, daysLeft };
}
