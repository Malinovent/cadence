import { describe, expect, it } from "vitest";
import { blockAriaLabel } from "./blockAria";
import { DEFAULT_CATEGORIES } from "./constants";
import type { Block } from "./model";
import { LIB_FR } from "./words.fr";

const cats = DEFAULT_CATEGORIES;
const blk = (over: Partial<Block> = {}): Block => ({
  id: "b1",
  catIds: ["rest"],
  day: 0,
  start: 540, // 9:00
  mins: 60,
  label: "",
  desc: "",
  done: false,
  ...over,
});

describe("blockAriaLabel", () => {
  it("names the area, day and time", () => {
    expect(blockAriaLabel(blk(), cats)).toBe("Rest, Mon · 9am–10am");
  });

  it("says when the block is done", () => {
    expect(blockAriaLabel(blk({ done: true }), cats)).toBe("Rest, Mon · 9am–10am, done");
  });

  it("joins several areas with and", () => {
    expect(blockAriaLabel(blk({ catIds: ["rest", "people"] }), cats)).toBe("Rest and People, Mon · 9am–10am");
    expect(blockAriaLabel(blk({ catIds: ["rest", "people", "work"] }), cats)).toBe(
      "Rest, People and Work, Mon · 9am–10am",
    );
  });

  it("names the buffer", () => {
    expect(blockAriaLabel(blk({ catIds: [], buffer: true }), cats)).toBe("Buffer, Mon · 9am–10am");
  });

  it("includes the block's title and skips unknown areas", () => {
    expect(blockAriaLabel(blk({ label: "Nap" }), cats)).toBe("Rest, Nap, Mon · 9am–10am");
    expect(blockAriaLabel(blk({ catIds: ["gone"] }), cats)).toBe("?, Mon · 9am–10am");
  });

  it("speaks French", () => {
    expect(blockAriaLabel(blk({ catIds: ["work"], done: true, day: 2, start: 810, mins: 90 }), cats, LIB_FR)).toBe(
      "Work, mer. · 13 h 30–15 h, fait",
    );
  });
});
