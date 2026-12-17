import { describe, expect, it } from "vitest";
import type { Block, CadenceData, Category } from "./model";
import { defaultData } from "./model";
import { dueReminders, remindAt, remindLabel, remindText } from "./remind";
import { LIB_EN } from "./words";
import { LIB_FR } from "./words.fr";

const NOW = new Date(2026, 11, 16, 12); // Wed 2026-12-16; its Monday is 2026-12-14

const blk = (o: Partial<Block> = {}): Block => ({
  id: "b1",
  day: 1,
  start: 18 * 60,
  mins: 60,
  catIds: ["rest"],
  desc: "",
  label: "",
  done: false,
  ...o,
});
const cats: Category[] = [
  { id: "rest", name: "Rest", color: "#000", targetMins: 0, blockMins: 60, limit: { kind: "floor", min: 0 } },
  { id: "ex", name: "Exercise", color: "#000", targetMins: 0, blockMins: 60, limit: { kind: "floor", min: 0 } },
];

describe("remindAt", () => {
  it("is null for a block with no reminder", () => {
    expect(remindAt({ day: 1, start: 1080, remind: undefined }, 0, NOW)).toBeNull();
  });

  it("is the block's start when the reminder is at the start", () => {
    expect(remindAt({ day: 1, start: 1080, remind: 0 }, 0, NOW)).toEqual(new Date(2026, 11, 15, 18, 0));
  });

  it("is the chosen number of minutes before the start", () => {
    expect(remindAt({ day: 1, start: 1080, remind: 25 }, 0, NOW)).toEqual(new Date(2026, 11, 15, 17, 35));
  });

  it("is next week's date on week 2", () => {
    expect(remindAt({ day: 1, start: 1080, remind: 25 }, 1, NOW)).toEqual(new Date(2026, 11, 22, 17, 35));
  });

  it("stays on the wall clock across a daylight-saving change", () => {
    // America/Montreal springs forward Sun 2027-03-14; the week of Mon 2027-03-15 is week 0 on 2027-03-17
    const now = new Date(2027, 2, 17, 12);
    const at = remindAt({ day: 2, start: 9 * 60, remind: 0 }, 0, now)!;
    expect(at.getHours()).toBe(9);
    expect(at.getDate()).toBe(17);
    // and from the week before, where the Monday is on the other side of the change
    const before = remindAt({ day: 6, start: 9 * 60, remind: 0 }, 1, new Date(2027, 2, 10, 12))!;
    expect(before.getHours()).toBe(9);
    expect(before.getDate()).toBe(21);
  });

  it("keeps the wall clock inside the day of the change itself", () => {
    // Sun 2027-03-14 03:00 is after the 02:00 jump: epoch-from-midnight would give 04:00
    const at = remindAt({ day: 6, start: 180, remind: 0 }, 0, new Date(2027, 2, 9, 12))!;
    expect(at.getDate()).toBe(14);
    expect(at.getHours()).toBe(3);
  });

  it("crosses midnight backwards when the lead time is longer than the start", () => {
    expect(remindAt({ day: 1, start: 30, remind: 60 }, 0, NOW)).toEqual(new Date(2026, 11, 14, 23, 30));
  });
});

const withBlocks = (w0: Block[], w1: Block[] = []): CadenceData => ({ ...defaultData(), cats, weeks: [w0, w1] });

describe("dueReminders", () => {
  it("includes a block with a reminder still to come", () => {
    const r = dueReminders(withBlocks([blk({ day: 4, remind: 25 })]), NOW);
    expect(r).toHaveLength(1);
    expect(r[0].blockId).toBe("b1");
    expect(r[0].at).toEqual(new Date(2026, 11, 18, 17, 35));
    expect(r[0].title).toBe("Rest");
  });
  it("leaves out a block with no reminder", () => {
    expect(dueReminders(withBlocks([blk()]), NOW)).toEqual([]);
  });
  it("leaves out a ticked block", () => {
    expect(dueReminders(withBlocks([blk({ remind: 0, done: true })]), NOW)).toEqual([]);
  });
  it("keeps a reminder due exactly now", () => {
    const at = new Date(2026, 11, 18, 17, 35);
    expect(dueReminders(withBlocks([blk({ day: 4, remind: 25 })]), at)).toHaveLength(1);
    expect(dueReminders(withBlocks([blk({ day: 4, remind: 25 })]), new Date(at.getTime() + 1))).toEqual([]);
  });
  it("leaves out a moment that has already passed", () => {
    // Mon of this week, 09:00, is before Wed noon
    expect(dueReminders(withBlocks([blk({ day: 0, start: 540, remind: 0 })]), NOW)).toEqual([]);
  });
  it("includes blocks from both weeks", () => {
    const r = dueReminders(withBlocks([blk({ id: "a", day: 4, remind: 0 })], [blk({ id: "b", remind: 0 })]), NOW);
    expect(r.map((x) => x.blockId)).toEqual(["a", "b"]);
    expect(r[1].at).toEqual(new Date(2026, 11, 22, 18, 0));
  });
});

describe("the wording", () => {
  it("says at the start and N minutes before", () => {
    expect(remindLabel(0)).toBe("At the start");
    expect(remindLabel(25)).toBe("25 minutes before");
    expect(remindLabel(1)).toBe("1 minute before");
  });

  it("says an hour or more the way the app says time", () => {
    expect(remindLabel(60)).toBe("1h before");
    expect(remindLabel(90)).toBe("1.5h before");
    expect(remindLabel(60, LIB_FR)).toBe("1 h avant");
    expect(remindLabel(25, LIB_FR)).toBe("25 minutes avant");
    expect(remindLabel(0, LIB_FR)).toBe("Au début");
  });

  it("names the block the way the grid does", () => {
    expect(remindText(blk({ remind: 25 }), cats)).toEqual({ title: "Rest", body: "Rest starts in 25 minutes" });
    expect(remindText(blk({ remind: 0 }), cats).body).toBe("Rest starts now");
    expect(remindText(blk({ catIds: ["ex"], label: "Long run", remind: 0 }), cats).title).toBe("Long run");
    expect(remindText(blk({ catIds: ["rest", "ex"], remind: 0 }), cats).title).toBe("Rest and Exercise");
    expect(remindText(blk({ catIds: [], buffer: true, remind: 0 }), cats, LIB_EN).title).toBe("Buffer");
    expect(remindText(blk({ catIds: [], buffer: true, remind: 0 }), cats, LIB_FR).title).toBe("Tampon");
  });
});
