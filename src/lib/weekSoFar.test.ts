import { describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "./balancedWeeks";
import type { Category, HistoryEntry } from "./model";
import { daysBehind, paceLimit, weekSoFar } from "./weekSoFar";

const h = (n: number) => n * 60;
const cat = (id: string, limit: Category["limit"]): Category => ({ id, name: id, color: "#000", targetMins: 0, blockMins: 60, limit });
const rest = cat("rest", { kind: "floor", min: h(14) });
const work = cat("work", { kind: "ceiling", max: h(40) });
const proj = cat("proj", { kind: "range", min: h(7), max: h(10) });
const cats = [rest, work, proj];
const tick = (catId: string, mins: number, date: Date): HistoryEntry => ({ id: `${catId}${+date}`, catId, mins, date: +date });
// the week of Monday Dec 14, 2026
describe("daysBehind", () => {
  it("counts whole days before today, from 0 on Monday to 6 on Sunday", () => {
    expect(daysBehind(new Date(2026, 11, 14, 23, 59))).toBe(0);
    expect(daysBehind(new Date(2026, 11, 17, 12))).toBe(3);
    expect(daysBehind(new Date(2026, 11, 20, 0, 1))).toBe(6);
  });
});

describe("paceLimit", () => {
  it("shrinks floors and low ends, never ceilings or top ends", () => {
    expect(paceLimit({ kind: "floor", min: 100 }, 0.5)).toEqual({ kind: "floor", min: 50 });
    expect(paceLimit({ kind: "ceiling", max: 100 }, 0.5)).toEqual({ kind: "ceiling", max: 100 });
    expect(paceLimit({ kind: "range", min: 100, max: 200 }, 0.25)).toEqual({ kind: "range", min: 25, max: 200 });
  });
});

describe("weekSoFar", () => {
  it("starts every week with all areas on track, so it never opens at zero", () => {
    const s = weekSoFar(cats, [], new Date(2026, 11, 14, 0, 5), DEFAULT_RULES);
    expect(s.onTrack).toBe(3);
    expect(s.total).toBe(3);
    expect(s.daysLeft).toBe(7);
  });
  it("judges floors at the week's pace and ceilings as they stand", () => {
    const thu = new Date(2026, 11, 17, 12); // Mon to Wed behind: 3/7 of the week
    const history = [
      tick("rest", h(5), new Date(2026, 11, 15)), // pace is 6h, 80% of that is 4.8h: on track
      tick("work", h(45), new Date(2026, 11, 16)), // past 40h + 10%: not
      tick("proj", h(2), new Date(2026, 11, 15)), // pace is 3h, 80% is 2.4h: not
    ];
    const s = weekSoFar(cats, history, thu, DEFAULT_RULES);
    expect(s.areas.map((a) => [a.id, a.onTrack])).toEqual([
      ["rest", true],
      ["work", false],
      ["proj", false],
    ]);
    expect(s.onTrack).toBe(1);
    expect(s.daysLeft).toBe(4); // Thursday to Sunday
  });
  it("counts only this week's ticks", () => {
    const history = [tick("rest", h(14), new Date(2026, 11, 10))]; // last week
    const s = weekSoFar([rest], history, new Date(2026, 11, 17, 12), DEFAULT_RULES);
    expect(s.onTrack).toBe(0);
  });
  it("has one day left on Sunday", () => {
    expect(weekSoFar(cats, [], new Date(2026, 11, 20, 9), DEFAULT_RULES).daysLeft).toBe(1);
  });
});
