import { describe, expect, it } from "vitest";
import { copyThisWeek } from "./actions";
import { defaultData, normalizeData, type Block, type CadenceData } from "./model";
import { addDays, catchUpWeeks, mondayOf, weekRange, weeksBetween, weekWillMove } from "./weekDates";

const block = (id: string, over: Partial<Block> = {}): Block => ({
  id,
  catIds: ["work"],
  day: 0,
  start: 9 * 60,
  mins: 60,
  label: "",
  desc: "",
  done: false,
  ...over,
});
const withWeeks = (w0: Block[], w1: Block[], weekOf: string | null): CadenceData => ({
  ...defaultData(),
  weeks: [w0, w1],
  calendar: { weekOf, past: [] },
});

describe("week dates", () => {
  it("finds the Monday of any day, Sunday included", () => {
    expect(mondayOf(new Date(2026, 11, 16, 23, 59))).toBe("2026-12-14"); // Wednesday
    expect(mondayOf(new Date(2026, 11, 14, 0, 1))).toBe("2026-12-14"); // Monday
    expect(mondayOf(new Date(2026, 11, 20, 22, 0))).toBe("2026-12-14"); // Sunday
    expect(mondayOf(new Date(2027, 0, 1))).toBe("2026-12-28"); // across the year
  });

  it("counts weeks and days between local dates", () => {
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(weeksBetween("2026-12-14", "2026-12-28")).toBe(2);
    expect(weeksBetween("2026-12-14", "2026-12-07")).toBe(-1);
    // a clock change inside the span doesn't break the count
    expect(weeksBetween("2026-03-02", "2026-03-16")).toBe(2);
  });

  it("writes a week's dates in English and French", () => {
    expect(weekRange("2026-12-14", "en")).toBe("Dec 14 to 20");
    expect(weekRange("2026-12-28", "en")).toBe("Dec 28 to Jan 3");
    expect(weekRange("2026-12-14", "fr")).toBe("14 au 20 déc.");
    expect(weekRange("2026-12-28", "fr")).toBe("28 déc. au 3 janv.");
  });
});

describe("catchUpWeeks", () => {
  const wed = new Date(2026, 11, 16, 10, 0);

  it("dates weeks saved before dated weeks to the current Monday, moving nothing", () => {
    const d = withWeeks([block("a")], [block("b")], null);
    const out = catchUpWeeks(d, wed);
    expect(out.calendar).toEqual({ weekOf: "2026-12-14", past: [] });
    expect(out.weeks).toBe(d.weeks);
    expect(weekWillMove(d, wed)).toBe(false);
  });

  it("changes nothing inside the same week", () => {
    const d = withWeeks([block("a")], [], "2026-12-14");
    expect(catchUpWeeks(d, wed)).toBe(d);
    expect(weekWillMove(d, wed)).toBe(false);
  });

  it("once a Monday passes, this week goes into the past and next week becomes this week", () => {
    const d = withWeeks([block("a", { done: true })], [block("b")], "2026-12-07");
    expect(weekWillMove(d, wed)).toBe(true);
    const out = catchUpWeeks(d, wed);
    expect(out.weeks[0].map((b) => b.id)).toEqual(["b"]);
    expect(out.weeks[1]).toEqual([]);
    expect(out.calendar.weekOf).toBe("2026-12-14");
    expect(out.calendar.past).toEqual([{ start: "2026-12-07", blocks: d.weeks[0] }]);
    expect(out.streaks.work).toEqual({ count: 1 }); // as Roll forward did
  });

  it("several Mondays: next week moves once more, and empty weeks aren't kept", () => {
    const d = withWeeks([block("a")], [block("b")], "2026-11-30");
    const out = catchUpWeeks(d, wed);
    expect(out.weeks).toEqual([[], []]);
    expect(out.calendar.past.map((p) => p.start)).toEqual(["2026-12-07", "2026-11-30"]);
    expect(out.calendar.weekOf).toBe("2026-12-14");
  });

  it("keeps the last twelve past weeks, newest first", () => {
    let d = withWeeks([], [], "2026-09-07");
    const now = new Date(2026, 8, 9);
    for (let i = 0; i < 14; i++) {
      d = { ...d, weeks: [[block(`w${i}`)], []] };
      const next = new Date(now);
      next.setDate(now.getDate() + 7 * (i + 1));
      d = catchUpWeeks(d, next);
    }
    expect(d.calendar.past).toHaveLength(12);
    expect(d.calendar.past[0].blocks[0].id).toBe("w13");
  });

  it("past weeks survive a save and load", () => {
    const d = catchUpWeeks(withWeeks([block("a")], [], "2026-12-07"), wed);
    const back = normalizeData(JSON.parse(JSON.stringify(d)));
    expect(back.dropped).toBe(0);
    expect(back.data.calendar).toEqual(d.calendar);
  });

  it("drops an unreadable past week and a bad date", () => {
    const back = normalizeData({ calendar: { weekOf: "next tuesday", past: [{ start: 3 }, { start: "2026-12-07", blocks: [] }] } });
    expect(back.data.calendar).toEqual({ weekOf: null, past: [{ start: "2026-12-07", blocks: [] }] });
    expect(back.dropped).toBe(1);
  });
});

describe("copyThisWeek", () => {
  it("puts fresh, unticked copies of this week's blocks in next week", () => {
    let n = 0;
    const d = withWeeks([block("a", { done: true, sourceTaskId: "t1" }), block("b", { day: 2 })], [], "2026-12-14");
    const out = copyThisWeek(d, { uid: () => `n${++n}` });
    expect(out.weeks[0]).toBe(d.weeks[0]);
    expect(out.weeks[1].map((b) => [b.id, b.day, b.done, b.sourceTaskId])).toEqual([
      ["n1", 0, false, undefined],
      ["n2", 2, false, undefined],
    ]);
  });

  it("does nothing when this week is empty", () => {
    const d = withWeeks([], [], "2026-12-14");
    expect(copyThisWeek(d)).toBe(d);
  });
});
