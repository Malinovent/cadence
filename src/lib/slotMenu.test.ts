import { describe, expect, it } from "vitest";
import { placeBlock } from "./actions";
import { BUFFER_ID, BUFFER_MINS, DEFAULT_CATEGORIES } from "./constants";
import { defaultData, type Block } from "./model";
import { canAddAt, firstFreeStart, menuPosition, nextFreeStart, pickPlacement, slotOptions } from "./slotMenu";

const cats = DEFAULT_CATEGORIES;
const blk = (id: string, day: number, start: number, mins: number): Block => ({
  id,
  catIds: ["work"],
  day,
  start,
  mins,
  label: "",
  desc: "",
  done: false,
});

describe("slot menu", () => {
  it("places an area at its usual length, the buffer at 30 minutes", () => {
    const work = cats.find((c) => c.id === "work")!;
    expect(pickPlacement([], cats, { day: 1, start: 540 }, "work")).toEqual({ start: 540, mins: work.blockMins });
    expect(pickPlacement([], cats, { day: 1, start: 540 }, BUFFER_ID)).toEqual({ start: 540, mins: BUFFER_MINS });
    expect(pickPlacement([], cats, { day: 1, start: 540 }, "nope")).toBeNull();
  });

  it("places exactly what placeBlock would", () => {
    const blocks = [blk("x", 1, 540, 60), blk("y", 1, 690, 60)]; // gap 600..690
    const p = pickPlacement(blocks, cats, { day: 1, start: 600 }, "work");
    const data = { ...defaultData(), weeks: [blocks, []] as [Block[], Block[]] };
    const made = placeBlock(data, 0, "work", 1, 600, undefined, { uid: () => "new" }).weeks[0].find(
      (b) => b.id === "new",
    )!;
    expect(p).toEqual({ start: made.start, mins: made.mins });
    expect(p).toEqual({ start: 600, mins: 90 }); // shrunk to fit
  });

  it("stays quiet on a full day", () => {
    const full = [blk("f", 0, 420, 960)];
    expect(canAddAt(full, 0, 600)).toBe(false);
    expect(canAddAt([], 0, 600)).toBe(true);
    expect(pickPlacement(full, cats, { day: 0, start: 600 }, "work")).toBeNull();
  });

  it("offers the areas in order, then the buffer", () => {
    expect(slotOptions(cats).map((o) => o.id)).toEqual([...cats.map((c) => c.id), BUFFER_ID]);
  });

  // keyboard add (a11y, 2026-11-20): Enter on a day header opens the window at the day's first free slot
  it("finds the first free slot of a day, the day's start when it is empty", () => {
    expect(firstFreeStart([], 0)).toBe(420); // 7:00, the default day start
    expect(firstFreeStart([blk("a", 0, 420, 120)], 0)).toBe(540); // after 7:00–9:00
    expect(firstFreeStart([blk("a", 0, 420, 120)], 1)).toBe(420); // another day is untouched
    expect(firstFreeStart([blk("a", 0, 480, 60)], 0)).toBe(420); // room before the first block
  });

  it("skips gaps too small for one step and respects the grid bounds", () => {
    // 7:00–9:15 then 9:30–10:00: the 15-minute gap can't hold a half-hour block
    expect(firstFreeStart([blk("a", 0, 420, 135), blk("b", 0, 570, 30)], 0)).toBe(600);
    expect(firstFreeStart([], 0, [480, 960])).toBe(480);
    expect(firstFreeStart([blk("a", 0, 480, 480)], 0, [480, 960])).toBeNull(); // full within bounds
  });

  it("returns null when the day is full", () => {
    expect(firstFreeStart([blk("f", 0, 420, 960)], 0)).toBeNull();
  });

  it("opens beside the tap, flipping left and staying inside the viewport", () => {
    const size = { w: 220, h: 300 };
    const vp = { w: 1000, h: 700 };
    expect(menuPosition({ x: 300, y: 200 }, size, vp)).toEqual({ left: 312, top: 184 });
    expect(menuPosition({ x: 900, y: 200 }, size, vp)).toEqual({ left: 668, top: 184 });
    expect(menuPosition({ x: 300, y: 650 }, size, vp).top).toBe(392);
    expect(menuPosition({ x: 100, y: 5 }, { w: 980, h: 300 }, vp)).toEqual({ left: 8, top: 8 });
  });
});

describe("nextFreeStart", () => {
  const b = (day: number, start: number, mins: number): Block => ({
    id: `${day}-${start}`,
    catIds: ["rest"],
    day,
    start,
    mins,
    label: "",
    desc: "",
    done: false,
  });
  const blocks = [b(2, 540, 180), b(2, 780, 120)];
  it("finds the first free half hour from now, rounded up", () => {
    expect(nextFreeStart(blocks, 2, 610, [420, 1380])).toBe(720); // 10:10 -> after the 9 to 12 block
    expect(nextFreeStart(blocks, 2, 725, [420, 1380])).toBe(750); // 12:05 -> 12:30, half an hour before 1pm
    expect(nextFreeStart(blocks, 2, 755, [420, 1380])).toBe(900); // 12:35 -> 1pm is taken, so 3pm
  });
  it("falls back to the day's first free slot late in the day, and is null on a full day", () => {
    expect(nextFreeStart(blocks, 2, 1400, [420, 1380])).toBe(420);
    expect(nextFreeStart([b(1, 420, 960)], 1, 420, [420, 1380])).toBeNull();
  });
});
