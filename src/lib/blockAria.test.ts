import { describe, expect, it } from "vitest";
import type { PushState } from "../sync/pushDevice";
import { blockAriaLabel } from "./blockAria";
import { DEFAULT_CATEGORIES } from "./constants";
import type { Block } from "./model";
import { LIB_EN } from "./words";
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

  // the bell on the block is for the eye only (a non-focusable image inside a button adds nothing to
  // its name), so this is the only place a reminder is spoken
  const READY: PushState = { kind: "ready", endpoint: "https://push.test/e1" };
  it("names a reminder and the lead time it was set to", () => {
    expect(blockAriaLabel(blk({ remind: 25 }), cats, LIB_EN, READY)).toBe(
      "Rest, Mon · 9am–10am, reminder: 25 minutes before",
    );
    expect(blockAriaLabel(blk({ remind: 0 }), cats, LIB_EN, READY)).toBe("Rest, Mon · 9am–10am, reminder: At the start");
    expect(blockAriaLabel(blk({ remind: 90 }), cats, LIB_EN, READY)).toBe("Rest, Mon · 9am–10am, reminder: 1.5h before");
    expect(blockAriaLabel(blk({ remind: 15, done: true }), cats, LIB_EN, READY)).toBe(
      "Rest, Mon · 9am–10am, reminder: 15 minutes before, done",
    );
  });

  // A sighted user sees a dimmed bell on these devices and the switch inside says why. The spoken
  // name IS the indicator for everyone else, so an unqualified "reminder: 25 minutes before" is the
  // silence-that-looks-like-success the design forbids.
  it.each<PushState>([{ kind: "signed-out" }, { kind: "denied" }, { kind: "needs-install" }, { kind: "unsupported" }, { kind: "askable" }])(
    "says a reminder will not arrive on this device (%j)",
    (push) => {
      expect(blockAriaLabel(blk({ remind: 25 }), cats, LIB_EN, push)).toBe(
        "Rest, Mon · 9am–10am, reminder: 25 minutes before, not on this device",
      );
    },
  );

  it("says the same while this device's state is still unknown", () => {
    // null is "not read yet": claiming it will arrive is the one answer that cannot be taken back
    expect(blockAriaLabel(blk({ remind: 25 }), cats, LIB_EN, null)).toBe(
      "Rest, Mon · 9am–10am, reminder: 25 minutes before, not on this device",
    );
  });

  it("says nothing about a reminder on a block that has none", () => {
    expect(blockAriaLabel(blk(), cats, LIB_EN, READY)).not.toMatch(/reminder/);
    expect(blockAriaLabel(blk({ remind: undefined }), cats, LIB_EN, READY)).toBe("Rest, Mon · 9am–10am");
    expect(blockAriaLabel(blk(), cats, LIB_EN, null)).toBe("Rest, Mon · 9am–10am");
  });

  it("speaks the reminder in French too", () => {
    expect(blockAriaLabel(blk({ remind: 25 }), cats, LIB_FR, READY)).toBe(
      "Rest, lun. · 9 h–10 h, rappel : 25 minutes avant",
    );
    expect(blockAriaLabel(blk({ remind: 25 }), cats, LIB_FR, { kind: "denied" })).toBe(
      "Rest, lun. · 9 h–10 h, rappel : 25 minutes avant, pas sur cet appareil",
    );
  });

  it("speaks French", () => {
    expect(blockAriaLabel(blk({ catIds: ["work"], done: true, day: 2, start: 810, mins: 90 }), cats, LIB_FR)).toBe(
      "Work, mer. · 13 h 30–15 h, fait",
    );
  });
});
