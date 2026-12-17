import { describe, expect, it } from "vitest";
import { normalizeData } from "./model";
import type { PushState } from "../sync/pushDevice";
import {
  isCustomLead,
  noteKey,
  parseLead,
  REMIND_DEFAULT,
  REMIND_MAX,
  remindBell,
  remindControl,
  remindDevice,
  turnOnRemind,
} from "./remindUi";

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
    expect(remindControl(25, { kind: "askable" }, "idle")).toEqual({
      on: false,
      enabled: true,
      picker: false,
      note: null,
      signIn: false,
    });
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

  it("offers no way to an account in a build that has none", () => {
    // VITE_SUPABASE_URL unset: pushState(null) is "signed-out" like any signed-out device, but the
    // sign-in page is a form with nothing behind it. The sentence still holds; the offer does not.
    expect(remindControl(25, { kind: "signed-out" }, "idle", false)).toEqual({
      on: false,
      enabled: false,
      picker: false,
      note: "remindNeedsAccount",
      signIn: false,
    });
    expect(remindDevice({ kind: "signed-out" }, "idle", false)).toEqual({
      note: "remindNeedsAccount",
      stop: false,
      signIn: false,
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

describe("the bell on the block", () => {
  it("is not there at all without a reminder, whatever this device can do", () => {
    expect(remindBell(undefined, READY)).toBe(null);
    expect(remindBell(undefined, { kind: "denied" })).toBe(null);
  });

  it("is lit only where a reminder can actually arrive", () => {
    expect(remindBell(25, READY)).toBe("on");
  });

  it("is dimmed on every device that cannot receive one, and while that is still unknown", () => {
    for (const kind of ["askable", "denied", "needs-install", "unsupported", "signed-out"] as const)
      expect(remindBell(25, { kind } as PushState)).toBe("dim");
    expect(remindBell(25, null)).toBe("dim");
  });
});

describe("a sentence that names the wrong device", () => {
  it("sends a phone to its settings and everything else to the browser's", () => {
    expect(noteKey("remindDenied", true)).toBe("remindDeniedPhone");
    expect(noteKey("remindDenied", false)).toBe("remindDenied");
  });

  it("leaves every other sentence alone on both surfaces", () => {
    for (const note of ["remindNeedsAccount", "remindNeedsInstall", "remindUnsupported", "remindNotReaching"] as const) {
      expect(noteKey(note, true)).toBe(note);
      expect(noteKey(note, false)).toBe(note);
    }
  });
});

describe("turning the switch on", () => {
  const deps = (ask: () => Promise<PushState>, read: () => Promise<PushState> = async () => ({ kind: "askable" })) => {
    const calls: string[] = [];
    return {
      calls,
      d: {
        ask: () => (calls.push("ask"), ask()),
        read: () => (calls.push("read"), read()),
      },
    };
  };

  it("asks this device rather than only reading it, and stores a lead time once it reads ready", async () => {
    const { calls, d } = deps(async () => READY);
    expect(await turnOnRemind(undefined, d)).toEqual({ push: READY, remind: REMIND_DEFAULT });
    expect(calls).toEqual(["ask"]); // a read alone would never repair a device registered elsewhere
  });

  it("keeps the lead time the block already carries instead of starting over", async () => {
    const { d } = deps(async () => READY);
    expect(await turnOnRemind(25, d)).toEqual({ push: READY, remind: 25 });
  });

  it("stores nothing when the ask ends in any state but ready", async () => {
    for (const kind of ["askable", "denied", "needs-install", "unsupported", "signed-out"] as const) {
      const { d } = deps(async () => ({ kind }) as PushState);
      expect(await turnOnRemind(25, d)).toEqual({ push: { kind } });
    }
  });

  it("catches a throw from the ask, reads this device instead of guessing, and stores nothing", async () => {
    const boom = new Error("permission prompt rejected");
    const { calls, d } = deps(
      () => Promise.reject(boom),
      async () => ({ kind: "denied" }),
    );
    expect(await turnOnRemind(25, d)).toEqual({ push: { kind: "denied" }, error: boom });
    expect(calls).toEqual(["ask", "read"]);
  });

  it("claims no state at all when the ask throws and the read fails too", async () => {
    const boom = new Error("gone");
    const { d } = deps(
      () => Promise.reject(boom),
      () => Promise.reject(new Error("also gone")),
    );
    expect(await turnOnRemind(25, d)).toEqual({ push: null, error: boom });
  });
});
