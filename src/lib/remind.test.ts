import { describe, expect, it } from "vitest";
import type { Block, Weeks } from "./model";
import { clampRemind, dueBetween, remindAt, remindersThisWeek, upcomingReminders } from "./remind";

const blk = (id: string, day: number, start: number, remind?: number, done = false): Block => ({
  id,
  catIds: ["rest"],
  day,
  start,
  mins: 60,
  label: "",
  desc: "",
  done,
  ...(remind !== undefined ? { remind } : {}),
});
// Wednesday Dec 16, 2026 at noon; the week starts Monday Dec 14
const now = new Date(2026, 11, 16, 12, 0);

describe("remindAt", () => {
  it("is the block's start less the minutes before, in this week or the next", () => {
    expect(remindAt(blk("a", 2, 19 * 60), 10, 0, now)).toEqual(new Date(2026, 11, 16, 18, 50));
    expect(remindAt(blk("a", 0, 9 * 60), 0, 1, now)).toEqual(new Date(2026, 11, 21, 9, 0));
  });
  it("can fall on the day before", () => {
    expect(remindAt(blk("a", 3, 30), 60, 0, now)).toEqual(new Date(2026, 11, 16, 23, 30));
  });
});

describe("upcomingReminders", () => {
  const weeks: Weeks = [
    [blk("past", 1, 9 * 60, 0), blk("off", 2, 19 * 60), blk("ticked", 2, 18 * 60, 5, true), blk("eve", 2, 19 * 60, 10), blk("thu", 3, 8 * 60, 15)],
    [blk("next", 0, 9 * 60, 30)],
  ];
  it("lists only blocks with a reminder still to come, soonest first", () => {
    expect(upcomingReminders(weeks, now).map((d) => d.block.id)).toEqual(["eve", "thu", "next"]);
  });
  it("counts this week's for Settings", () => {
    expect(remindersThisWeek(weeks, now)).toBe(2);
  });
  it("finds the ones that came due between two checks, once", () => {
    const since = new Date(2026, 11, 16, 18, 49);
    expect(dueBetween(weeks, since, new Date(2026, 11, 16, 18, 51)).map((d) => d.block.id)).toEqual(["eve"]);
    expect(dueBetween(weeks, new Date(2026, 11, 16, 18, 51), new Date(2026, 11, 16, 18, 52))).toEqual([]);
  });
});

describe("clampRemind", () => {
  it("keeps whole minutes from 0 to a day", () => {
    expect(clampRemind(-5)).toBe(0);
    expect(clampRemind(20.4)).toBe(20);
    expect(clampRemind(5000)).toBe(1440);
    expect(clampRemind(NaN)).toBe(15);
  });
});
