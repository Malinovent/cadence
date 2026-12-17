import { describe, expect, it } from "vitest";
import { normalizeData } from "./model";
import type { PushState } from "../sync/pushDevice";
import { parseLead, REMIND_DEFAULT, REMIND_MAX, isCustomLead, remindControl, remindDevice } from "./remindUi";

const READY: PushState = { kind: "ready", endpoint: "https://push.test/e1" };

describe("the Remind me switch", () => {
  it("reads on, with the lead-time picker, when the block has a reminder and this device is subscribed", () => {
    expect(remindControl(15, READY, "sent")).toEqual({
      on: true,
      enabled: true,
      picker: true,
      note: null,
      signIn: false,
    });
  });

  it("reads off, with no picker, for a block with no reminder on a subscribed device", () => {
    expect(remindControl(undefined, READY, "sent")).toEqual({
      on: false,
      enabled: true,
      picker: false,
      note: null,
      signIn: false,
    });
  });

  it("reads off on a device that was never asked, even when the block already has a reminder", () => {
    // the reminder came from another device: nothing arrives here until this one subscribes
    expect(remindControl(25, { kind: "askable" }, "idle")).toMatchObject({ on: false, enabled: true, picker: false });
  });

  it("reads off and cannot be tapped while this device's state is still unknown", () => {
    expect(remindControl(25, null, "idle")).toEqual({
      on: false,
      enabled: false,
      picker: false,
      note: null,
      signIn: false,
    });
  });

  it("says an account is what would help when signed out, and never looks askable", () => {
    expect(remindControl(25, { kind: "signed-out" }, "idle")).toEqual({
      on: false,
      enabled: false,
      picker: false,
      note: "remindNeedsAccount",
      signIn: true,
    });
  });

  it("reads off and disabled, each with its own sentence, when a tap would not help", () => {
    const cases: [PushState["kind"], string][] = [
      ["denied", "remindDenied"],
      ["needs-install", "remindNeedsInstall"],
      ["unsupported", "remindUnsupported"],
    ];
    for (const [kind, note] of cases)
      expect(remindControl(25, { kind } as PushState, "idle")).toEqual({
        on: false,
        enabled: false,
        picker: false,
        note,
        signIn: false,
      });
  });

  it("keeps the switch on but says so when this device's reminders are not reaching the server", () => {
    expect(remindControl(15, READY, "failed")).toEqual({
      on: true,
      enabled: true,
      picker: true,
      note: "remindNotReaching",
      signIn: false,
    });
  });

  it("stays quiet about a failed upload on a block that has no reminder of its own", () => {
    expect(remindControl(undefined, READY, "failed").note).toBe(null);
  });
});

describe("this device's reminders, in Settings", () => {
  it("says it will receive them once it is subscribed and the server has them", () => {
    expect(remindDevice(READY, "sent")).toEqual({ note: "on", stop: true, signIn: false });
  });

  it("still offers to stop them here, but says they are not arriving, when the upload failed", () => {
    expect(remindDevice(READY, "failed")).toEqual({ note: "remindNotReaching", stop: true, signIn: false });
  });

  it("says nothing is set up here on a device that was never asked, with nothing to stop", () => {
    expect(remindDevice({ kind: "askable" }, "idle")).toEqual({ note: "off", stop: false, signIn: false });
  });

  it("offers the way to an account when signed out, and the same sentences as the block switch otherwise", () => {
    expect(remindDevice({ kind: "signed-out" }, "idle")).toEqual({
      note: "remindNeedsAccount",
      stop: false,
      signIn: true,
    });
    expect(remindDevice({ kind: "denied" }, "idle")).toEqual({ note: "remindDenied", stop: false, signIn: false });
    expect(remindDevice({ kind: "needs-install" }, "idle")).toEqual({
      note: "remindNeedsInstall",
      stop: false,
      signIn: false,
    });
    expect(remindDevice({ kind: "unsupported" }, "idle")).toEqual({
      note: "remindUnsupported",
      stop: false,
      signIn: false,
    });
  });

  it("says nothing at all while this device's state is still unknown", () => {
    expect(remindDevice(null, "idle")).toEqual({ note: null, stop: false, signIn: false });
  });
});

describe("the lead time someone types", () => {
  it("keeps whole minutes inside the 0 to 1440 the data model holds", () => {
    expect(parseLead("25")).toBe(25);
    expect(parseLead("0")).toBe(0);
    expect(parseLead(" 90 ")).toBe(90);
    expect(parseLead("-5")).toBe(0);
    expect(parseLead("5000")).toBe(REMIND_MAX);
    expect(parseLead("12.6")).toBe(13);
  });

  it("is nothing at all when the field is empty or not a number, so the stored lead time stays", () => {
    expect(parseLead("")).toBe(null);
    expect(parseLead("   ")).toBe(null);
    expect(parseLead("soon")).toBe(null);
    expect(parseLead("Infinity")).toBe(null);
  });

  it("is clamped to exactly what normalizeData keeps, so the field can never store a dropped value", () => {
    const block = (remind: number) => ({ id: "a", catIds: ["work"], day: 0, start: 540, mins: 60, label: "", desc: "", done: false, remind });
    const kept = (remind: number) => normalizeData({ weeks: [[block(remind)], []] }).data.weeks[0][0].remind;
    expect(kept(REMIND_MAX)).toBe(REMIND_MAX);
    expect(kept(REMIND_MAX + 1)).toBeUndefined(); // one more is damage, and is dropped
    expect(kept(parseLead(String(REMIND_MAX + 1))!)).toBe(REMIND_MAX);
  });

  it("calls a lead time custom only when it is not one of the offered presets", () => {
    expect(isCustomLead(25)).toBe(true);
    expect(isCustomLead(0)).toBe(false);
    expect(isCustomLead(15)).toBe(false);
    expect(isCustomLead(60)).toBe(false);
    expect(isCustomLead(REMIND_DEFAULT)).toBe(false);
  });
});
