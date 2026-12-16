// "This week so far" above the grid (JP, 2026-12-16; a meter from 23:17, since "3 of 4 areas on
// track" was hard to read), in place of the season's count, which now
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

/** fine: on pace; under: behind the week's pace; over: past its top end. */
export type Lean = "fine" | "under" | "over";
export type AreaPace = {
  id: string;
  name: string;
  color: string;
  onTrack: boolean;
  lean: Lean;
  /** How far off, in minutes, rounded to the half hour (0 when on pace). */
  by: number;
  /** 1 on pace, falling toward 0 the further off it is. */
  closeness: number;
};
/** balanced: every area on pace. mostly: a little off. leaning: well off. */
export type Mood = "balanced" | "mostly" | "leaning";
export type WeekSoFar = {
  areas: AreaPace[];
  onTrack: number;
  total: number;
  daysLeft: number;
  /** 0 to 1, the average closeness of the areas: where the meter's marker sits. */
  score: number;
  mood: Mood;
  /** The area that pulls the week furthest off (null when balanced). */
  worst: AreaPace | null;
};

/** At or above this average closeness the week reads as mostly balanced. */
export const MOSTLY_AT = 0.75;

const halfHours = (mins: number): number => Math.max(30, Math.round(mins / 30) * 30);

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
  const areas = cats.map((c): AreaPace => {
    const t = ticked.get(c.id) ?? 0;
    const pace = paceLimit(c.limit, share);
    const base = { id: c.id, name: c.name, color: c.color };
    if (limitKept(pace, t, rules)) return { ...base, onTrack: true, lean: "fine", by: 0, closeness: 1 };
    const max = pace.kind === "floor" ? Infinity : pace.max;
    const cap = max * (1 + rules.ceilingOverPct / 100);
    if (t > cap) return { ...base, onTrack: false, lean: "over", by: halfHours(t - max), closeness: cap / t };
    const min = pace.kind === "ceiling" ? 0 : pace.min;
    const need = (min * rules.floorPct) / 100;
    return { ...base, onTrack: false, lean: "under", by: halfHours(min - t), closeness: need > 0 ? t / need : 1 };
  });
  // whole days still ahead, today included
  const daysLeft = 7 - behind;
  const score = areas.length ? areas.reduce((n, a) => n + a.closeness, 0) / areas.length : 1;
  const off = areas.filter((a) => !a.onTrack);
  const worst = off.length ? off.reduce((w, a) => (a.closeness < w.closeness ? a : w)) : null;
  const mood: Mood = !off.length ? "balanced" : score >= MOSTLY_AT ? "mostly" : "leaning";
  return { areas, onTrack: areas.length - off.length, total: areas.length, daysLeft, score, mood, worst };
}

/** The area a leaning week leans toward: the one furthest past its top end, if any. */
export const leansToward = (s: WeekSoFar): AreaPace | null =>
  s.areas.filter((a) => a.lean === "over").reduce<AreaPace | null>((w, a) => (!w || a.closeness < w.closeness ? a : w), null);
