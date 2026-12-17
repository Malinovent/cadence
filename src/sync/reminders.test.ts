// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { defaultData, type Block } from "../lib/model";
import type { StorageLike } from "../lib/storage";
import { createCadenceStore, type CadenceStore } from "../state/store";
import { LIB_EN } from "../lib/words";
import { LIB_FR } from "../lib/words.fr";
import type { PushState } from "./pushDevice";
// Vite hands these over as text, so no Node APIs are needed and it typechecks with the app.
import sql from "../../supabase/schema.sql?raw";
import src from "./reminders.ts?raw";
import { createReminderLane, isEndpointNotRegistered, NOT_YOUR_DEVICE, REMINDERS_DEBOUNCE_MS, type ReminderLane } from "./reminders";
import { getReminderUpload, setReminderUpload, subscribeReminderUpload } from "./reminderUpload";
import type { ReminderUpload } from "../lib/remindUi";

const memStorage = (): StorageLike => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

const T0 = new Date(2026, 11, 16, 12); // Wed 2026-12-16; its Monday is 2026-12-14
const blk = (id: string, day: number, o: Partial<Block> = {}): Block => ({
  id, day, start: 18 * 60, mins: 60, catIds: ["rest"], desc: "", label: "", done: false, remind: 30, ...o,
});

type Call = { fn: string; args: { p_endpoint: string; p_reminders: { blockId: string; at: string; title: string; body: string }[] } };
type RpcResult = { error: { code?: string; message?: string } | null };

const fakeClient = () => {
  const calls: Call[] = [];
  const results: RpcResult[] = [];
  const state = { userOk: true, getUsers: 0 };
  const client = {
    rpc: vi.fn(async (fn: string, args: Call["args"]) => {
      calls.push({ fn, args: JSON.parse(JSON.stringify(args)) });
      return results.shift() ?? { error: null };
    }),
    auth: {
      getUser: vi.fn(async () => {
        state.getUsers++;
        return state.userOk ? { data: { user: { id: "u" } }, error: null } : { data: { user: null }, error: { message: "expired" } };
      }),
    },
  };
  return { client: client as unknown as SupabaseClient, calls, results, state };
};

let store: CadenceStore;
let clock: Date;
let current: PushState;
let asked: number;
let askResult: PushState;
let lane: ReminderLane;
let words = LIB_EN;
let fc: ReturnType<typeof fakeClient>;

const startLane = () => {
  lane = createReminderLane({
    store,
    client: fc.client,
    now: () => clock,
    words: () => words,
    push: {
      pushState: async () => current,
      askAndSubscribe: async () => (asked++, (current = askResult)),
    },
  });
  lane.start();
};
const settle = () => vi.advanceTimersByTimeAsync(0);
const addBlock = (b: Block) => store.edit((d) => ({ ...d, weeks: [[...d.weeks[0], b], d.weeks[1]] }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  store = createCadenceStore({ storage: memStorage() });
  store.edit((d) => ({ ...defaultData(), cats: d.cats, weeks: [[blk("b1", 3)], []] })); // Thu 17th 18:00, 30 min before
  clock = new Date(T0);
  current = { kind: "ready", endpoint: "https://push.test/e1" };
  askResult = { kind: "ready", endpoint: "https://push.test/e1" };
  asked = 0;
  words = LIB_EN;
  fc = fakeClient();
});
afterEach(() => {
  lane?.stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the reminder lane", () => {
  it("uploads this device's set when it starts", async () => {
    startLane();
    await settle();
    expect(fc.calls).toHaveLength(1);
    expect(fc.calls[0].fn).toBe("set_reminders");
    expect(Object.keys(fc.calls[0].args).sort()).toEqual(["p_endpoint", "p_reminders"]);
    expect(fc.calls[0].args.p_endpoint).toBe("https://push.test/e1");
    const [r] = fc.calls[0].args.p_reminders;
    expect(Object.keys(r).sort()).toEqual(["at", "blockId", "body", "title"]);
    expect(r.blockId).toBe("b1");
    expect(r.at).toBe(new Date(2026, 11, 17, 17, 30).toISOString()); // an ISO string, not a Date
  });

  it("uploads again, debounced, when the data changes", async () => {
    startLane();
    await settle();
    addBlock(blk("b2", 4));
    addBlock(blk("b3", 5));
    await vi.advanceTimersByTimeAsync(REMINDERS_DEBOUNCE_MS - 1);
    expect(fc.calls).toHaveLength(1); // still waiting
    await vi.advanceTimersByTimeAsync(1);
    expect(fc.calls).toHaveLength(2); // one upload for both edits
    expect(fc.calls[1].args.p_reminders.map((r) => r.blockId).sort()).toEqual(["b1", "b2", "b3"]);
  });

  it("sends nothing for a change that leaves the set as it was", async () => {
    startLane();
    await settle();
    store.edit((d) => ({ ...d, weeks: [[...d.weeks[0], blk("quiet", 4, { remind: undefined })], d.weeks[1]] }));
    await vi.advanceTimersByTimeAsync(REMINDERS_DEBOUNCE_MS * 2);
    expect(fc.calls).toHaveLength(1);
  });

  it("uploads when the page becomes visible", async () => {
    startLane();
    await settle();
    document.dispatchEvent(new Event("visibilitychange")); // jsdom: visibilityState is "visible"
    await settle();
    expect(fc.calls).toHaveLength(2);
  });

  it("uploads when this device comes back online", async () => {
    // Setting a reminder offline is an ordinary thing to do in a local-first app. Without this the
    // upload failed and nothing tried again until the day rolled over or something else changed.
    fc.results.push({ error: { message: "offline" } });
    startLane();
    await settle();
    expect(getReminderUpload()).toBe("failed");
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(fc.calls).toHaveLength(2);
    expect(getReminderUpload()).toBe("sent");
  });

  it("uploads when the day rolls over while the app is open", async () => {
    startLane();
    await settle();
    expect(fc.calls[0].args.p_reminders.map((r) => r.blockId)).toEqual(["b1"]);
    clock = new Date(2026, 11, 17, 17, 45); // past b1's moment, the next day: refresh() is what the hook calls
    lane.refresh();
    await settle();
    expect(fc.calls).toHaveLength(2);
    expect(fc.calls[1].args.p_reminders).toEqual([]); // week 0 is this week as of now
  });

  it("uploads nothing when signed out", async () => {
    current = { kind: "signed-out" };
    startLane();
    await settle();
    lane.refresh();
    await settle();
    expect(fc.calls).toHaveLength(0);
  });

  it.each<PushState>([{ kind: "askable" }, { kind: "denied" }, { kind: "needs-install" }, { kind: "unsupported" }])(
    "uploads nothing when this device cannot receive notifications (%j)",
    async (s) => {
      current = s;
      startLane();
      await settle();
      expect(fc.calls).toHaveLength(0);
      expect(asked).toBe(0); // never prompts: it has no tap to prompt from
    },
  );

  it("uploads without Pro", async () => {
    // the lane is handed no sync state at all, and meta carries no Pro: it must still upload
    expect(store.getSnapshot().meta.userId).toBeNull();
    startLane();
    await settle();
    expect(fc.calls).toHaveLength(1);
    expect(src).not.toMatch(/canSync|\.pro\b|pro ===|(?:from|import)\s*\(?\s*["']\.\/engine/);
  });

  it("sends only its own endpoint's set", async () => {
    startLane();
    await settle();
    current = { kind: "ready", endpoint: "https://push.test/other-device" };
    lane.refresh();
    await settle();
    expect(fc.calls.map((c) => c.args.p_endpoint)).toEqual(["https://push.test/e1", "https://push.test/other-device"]);
    expect(JSON.stringify(fc.calls[1].args)).not.toContain("e1");
  });

  it("words the notification in the language chosen when it uploads, not when the lane started", async () => {
    startLane();
    await settle();
    expect(fc.calls[0].args.p_reminders[0].body).toBe("Rest starts in 30 minutes");
    words = LIB_FR; // Settings changed the language while the lane was running
    lane.refresh();
    await settle();
    const fr = fc.calls[1].args.p_reminders[0];
    expect(fr.body).toBe(LIB_FR.remind.startsIn("Rest", "30 minutes")); // fails if the words default back to LIB_EN
    expect(fr.body).toContain("commence dans");
    expect(fr.body).not.toBe(fc.calls[0].args.p_reminders[0].body);
  });

  it("does not upload after stop", async () => {
    startLane();
    await settle();
    lane.stop();
    addBlock(blk("b2", 4));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    lane.refresh();
    await vi.advanceTimersByTimeAsync(REMINDERS_DEBOUNCE_MS * 2);
    expect(fc.calls).toHaveLength(1);
  });

  it("runs one upload at a time and follows up once with the latest data", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fc.client.rpc = vi.fn(async (fn: string, args: Call["args"]) => {
      fc.calls.push({ fn, args: JSON.parse(JSON.stringify(args)) });
      if (fc.calls.length === 1) await gate;
      return { error: null };
    }) as never;
    startLane();
    await settle();
    addBlock(blk("b2", 4));
    await vi.advanceTimersByTimeAsync(REMINDERS_DEBOUNCE_MS); // fires while the first is still out
    expect(fc.calls).toHaveLength(1);
    release();
    await settle();
    expect(fc.calls).toHaveLength(2);
    expect(fc.calls[1].args.p_reminders.map((r) => r.blockId).sort()).toEqual(["b1", "b2"]);
  });
});

describe("when the server does not know this device", () => {
  const notYours = { error: { code: "42501", message: NOT_YOUR_DEVICE } };

  it("registers the device again and retries once, with the endpoint that registered", async () => {
    fc.results.push(notYours);
    askResult = { kind: "ready", endpoint: "https://push.test/e2" };
    startLane();
    await settle();
    expect(asked).toBe(1);
    expect(fc.calls.map((c) => c.args.p_endpoint)).toEqual(["https://push.test/e1", "https://push.test/e2"]);
    expect(fc.calls[1].args.p_reminders).toEqual(fc.calls[0].args.p_reminders);
  });

  it("gives up after one retry: a second refusal does not register again", async () => {
    fc.results.push(notYours, notYours, notYours);
    startLane();
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toBe(1);
    expect(fc.calls).toHaveLength(2);
  });

  it("does not register again when the lane was stopped while the refused upload was in flight", async () => {
    fc.results.push(notYours);
    const rpc = fc.client.rpc;
    fc.client.rpc = vi.fn(async (...a: Parameters<typeof rpc>) => {
      const r = await rpc(...a);
      lane.stop(); // the refusal arrives after unmount
      return r;
    }) as never;
    startLane();
    await settle();
    expect(asked).toBe(0);
    expect(fc.calls).toHaveLength(1);
  });

  it("does not retry when registering again did not end ready", async () => {
    fc.results.push(notYours);
    askResult = { kind: "askable" };
    startLane();
    await settle();
    expect(asked).toBe(1);
    expect(fc.calls).toHaveLength(1);
  });

  it("does not register again for an ordinary refusal", async () => {
    fc.results.push({ error: { code: "42501", message: 'new row violates row-level security policy for table "reminders"' } });
    startLane();
    await settle();
    expect(asked).toBe(0);
    expect(fc.calls).toHaveLength(1);
  });

  it("does not register again for 'not signed in'", async () => {
    fc.results.push({ error: { code: "42501", message: "set_reminders: not signed in" } });
    startLane();
    await settle();
    expect(asked).toBe(0);
  });

  it("does not register again when the token has expired, even with the same message", async () => {
    fc.state.userOk = false;
    fc.results.push(notYours);
    startLane();
    await settle();
    expect(fc.state.getUsers).toBe(1); // it did check
    expect(asked).toBe(0);
    expect(fc.calls).toHaveLength(1);
  });

  it("does not register again for a network failure", async () => {
    fc.client.rpc = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as never;
    startLane();
    await settle();
    expect(asked).toBe(0);
  });

  it("retries the same set on the next trigger after a failed upload", async () => {
    fc.results.push({ error: { code: "PGRST000", message: "down" } });
    startLane();
    await settle();
    lane.refresh();
    await settle();
    expect(fc.calls).toHaveLength(2);
    // and a plain store change re-sends too, since nothing was accepted
    expect(fc.calls[1].args).toEqual(fc.calls[0].args);
  });

  it("isEndpointNotRegistered needs code, message and a live session together", async () => {
    const msg = { code: "42501", message: NOT_YOUR_DEVICE };
    const ok = fakeClient();
    expect(await isEndpointNotRegistered(ok.client, msg)).toBe(true);
    expect(await isEndpointNotRegistered(ok.client, { ...msg, code: "23505" })).toBe(false); // code leg
    expect(await isEndpointNotRegistered(ok.client, { message: NOT_YOUR_DEVICE })).toBe(false);
    expect(await isEndpointNotRegistered(ok.client, { ...msg, message: "set_reminders: not signed in" })).toBe(false); // message leg
    expect(await isEndpointNotRegistered(ok.client, { code: "42501" })).toBe(false);
    const expired = fakeClient();
    expired.state.userOk = false; // session leg
    expect(await isEndpointNotRegistered(expired.client, msg)).toBe(false);
    expect(expired.state.getUsers).toBe(1); // the check ran, it was not short-circuited
  });

  it("the text it matches is still what the schema raises", () => {
    expect(sql).toContain(`raise exception '${NOT_YOUR_DEVICE}' using errcode = '42501'`);
  });
});

// Requirement: a failure the lane's self-healing does not cover (an ordinary refusal, an expired
// token, the server down) must not be invisible. The switch on a block reads this.
describe("whether this device's reminders are reaching the server", () => {
  beforeEach(() => setReminderUpload("idle"));

  it("says sent once the server accepts this device's set", async () => {
    startLane();
    await settle();
    expect(getReminderUpload()).toBe("sent");
  });

  it("says failed when the upload is refused, and sent again when a later one gets through", async () => {
    fc.results.push({ error: { code: "42501", message: "permission denied" } });
    startLane();
    await settle();
    expect(getReminderUpload()).toBe("failed");
    lane.refresh();
    await settle();
    expect(getReminderUpload()).toBe("sent");
  });

  it("says failed when the server cannot be reached at all", async () => {
    fc.client.rpc = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as never;
    startLane();
    await settle();
    expect(getReminderUpload()).toBe("failed");
  });

  it("says failed when registering this device again did not repair it", async () => {
    fc.results.push({ error: { code: "42501", message: NOT_YOUR_DEVICE } });
    askResult = { kind: "askable" }; // the re-registration did not end ready
    startLane();
    await settle();
    expect(getReminderUpload()).toBe("failed");
  });

  it("claims nothing on a device that is not subscribed, and nothing after the lane stops", async () => {
    setReminderUpload("sent"); // whatever an earlier device left behind must not stand
    current = { kind: "askable" };
    startLane();
    await settle();
    expect(getReminderUpload()).toBe("idle");
    lane.stop();
    current = { kind: "ready", endpoint: "https://push.test/e1" };
    startLane();
    await settle();
    expect(getReminderUpload()).toBe("sent");
    lane.stop();
    expect(getReminderUpload()).toBe("idle");
  });

  it("tells whoever is watching, and stops telling once they let go", () => {
    const seen: ReminderUpload[] = [];
    const off = subscribeReminderUpload(() => seen.push(getReminderUpload()));
    setReminderUpload("failed");
    setReminderUpload("failed"); // the same value again is not news
    setReminderUpload("sent");
    off();
    setReminderUpload("failed");
    expect(seen).toEqual(["failed", "sent"]);
  });
});
