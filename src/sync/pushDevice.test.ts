// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./client", () => ({ supabase: null }));

import type { SupabaseClient } from "@supabase/supabase-js";
import { askAndSubscribe, dropDevice, dropThisDevice, pushState, urlBase64ToBytes } from "./pushDevice";

const KEY = "BPhY-_x0"; // base64url, 6 bytes once decoded
const KEY_BYTES = [4, 248, 88, 251, 252, 116]; // BPhY-_x0 decoded
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15";

type FakeSub = { endpoint: string; toJSON: () => unknown; unsubscribe: () => Promise<boolean> };
const mkSub = (endpoint: string, sub: { current: FakeSub | null }, unsubOk = true): FakeSub => ({
  endpoint,
  toJSON: () => ({ endpoint, keys: { p256dh: "P-" + endpoint, auth: "A-" + endpoint } }),
  unsubscribe: async () => {
    if (unsubOk) sub.current = null;
    return unsubOk;
  },
});

// a stand-in service worker: subscribe() hands out endpoint-1, endpoint-2, ... like a browser would after unsubscribe()
function stubBrowser(opts: { permission?: NotificationPermission; request?: NotificationPermission; existing?: string; stuck?: boolean } = {}) {
  const sub: { current: FakeSub | null } = { current: null };
  let n = 0;
  if (opts.existing) sub.current = mkSub(opts.existing, sub, !opts.stuck);
  const subscribe = vi.fn(async (o: unknown) => (void o, (sub.current = mkSub(`https://push.test/e${++n}`, sub))));
  const reg = { pushManager: { getSubscription: async () => sub.current, subscribe } };
  vi.stubGlobal("navigator", {
    userAgent: "Mozilla/5.0 Chrome",
    maxTouchPoints: 0,
    serviceWorker: { getRegistration: async () => reg, ready: Promise.resolve(reg) },
  });
  const perm = { permission: opts.permission ?? "default" };
  const requestPermission = vi.fn(async () => {
    perm.permission = opts.request ?? "granted";
    return perm.permission;
  });
  vi.stubGlobal("Notification", Object.assign(function () {}, perm, { requestPermission }));
  Object.defineProperty(Notification, "permission", { get: () => perm.permission, configurable: true });
  vi.stubGlobal("PushManager", function () {});
  return { sub, subscribe, requestPermission, perm };
}

type Call = { op: string; row?: Record<string, unknown>; opts?: unknown; eq?: [string, string] };
type E = { code: string; message: string };
function fakeDb(o: { upsertErrors?: E[]; session?: boolean; deleteError?: E; upsertThrows?: boolean; tokenExpired?: boolean } = {}) {
  const calls: Call[] = [];
  const errors = [...(o.upsertErrors ?? [])];
  const client = {
    auth: {
      getSession: async () => ({ data: { session: o.session === false ? null : { user: { id: "user-1" } } } }),
      getUser: async () =>
        o.tokenExpired ? { data: { user: null }, error: { message: "JWT expired" } } : { data: { user: { id: "user-1" } }, error: null },
    },
    from: (table: string) => {
      expect(table).toBe("push_subscriptions");
      return {
        upsert: async (row: Record<string, unknown>, opts: unknown) => {
          calls.push({ op: "upsert", row, opts });
          if (o.upsertThrows) throw new Error("offline");
          return { error: errors.shift() ?? null };
        },
        delete: () => ({
          eq: async (col: string, val: string) => {
            calls.push({ op: "delete", eq: [col, val] });
            return { error: o.deleteError ?? null };
          },
        }),
      };
    },
  };
  return { calls, c: client as unknown as SupabaseClient };
}

beforeEach(() => {
  vi.stubEnv("VITE_VAPID_PUBLIC_KEY", KEY);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const MINE = "https://push.test/mine";

describe("pushState", () => {
  it("is unsupported without a service worker", async () => {
    stubBrowser();
    vi.stubGlobal("navigator", { userAgent: "x", maxTouchPoints: 0 });
    expect(await pushState(fakeDb().c)).toEqual({ kind: "unsupported" });
  });
  it("is unsupported when a desktop browser has no push at all", async () => {
    stubBrowser();
    delete (globalThis as { Notification?: unknown }).Notification;
    expect(await pushState(fakeDb().c)).toEqual({ kind: "unsupported" });
  });
  it("is needs-install on an iPhone tab, where Notification is missing", async () => {
    stubBrowser();
    vi.stubGlobal("navigator", { ...navigator, userAgent: PHONE });
    delete (globalThis as { Notification?: unknown }).Notification;
    expect(await pushState(fakeDb().c)).toEqual({ kind: "needs-install" });
  });
  it("is askable when permission is default", async () => {
    const b = stubBrowser({ permission: "default" });
    expect(await pushState(fakeDb().c)).toEqual({ kind: "askable" });
    expect(b.requestPermission).not.toHaveBeenCalled(); // never asks
  });
  it("is askable when permission is granted but nothing is subscribed yet", async () => {
    stubBrowser({ permission: "granted" });
    expect(await pushState(fakeDb().c)).toEqual({ kind: "askable" });
  });
  it("is denied when permission is denied", async () => {
    stubBrowser({ permission: "denied" });
    expect(await pushState(fakeDb().c)).toEqual({ kind: "denied" });
  });
  it("is ready with the endpoint when a subscription exists and someone is signed in", async () => {
    stubBrowser({ permission: "granted", existing: MINE });
    expect(await pushState(fakeDb().c)).toEqual({ kind: "ready", endpoint: MINE });
  });
  it("is denied, not ready, when permission was revoked after subscribing", async () => {
    stubBrowser({ permission: "denied", existing: MINE });
    expect(await pushState(fakeDb().c)).toEqual({ kind: "denied" });
  });
  // finding 1, path A: a surviving subscription with no account is not ready
  it("is signed-out, not ready, when a granted subscription survives but nobody is signed in", async () => {
    stubBrowser({ permission: "granted", existing: MINE });
    expect(await pushState(fakeDb({ session: false }).c)).toEqual({ kind: "signed-out" });
    expect(await pushState(null)).toEqual({ kind: "signed-out" });
  });
  it("is signed-out, not askable, when nobody is signed in and nothing is subscribed", async () => {
    stubBrowser({ permission: "default" });
    expect(await pushState(fakeDb({ session: false }).c)).toEqual({ kind: "signed-out" });
  });
});

describe("askAndSubscribe", () => {
  it("subscribes with the VAPID key and stores the row, upserting on endpoint", async () => {
    const b = stubBrowser();
    const { c, calls } = fakeDb();
    expect(await askAndSubscribe(c)).toEqual({ kind: "ready", endpoint: "https://push.test/e1" });
    expect(b.requestPermission).toHaveBeenCalledTimes(1);
    const arg = b.subscribe.mock.calls[0][0] as { userVisibleOnly: boolean; applicationServerKey: Uint8Array };
    expect(arg.userVisibleOnly).toBe(true);
    expect(Array.from(arg.applicationServerKey)).toEqual(KEY_BYTES);
    expect(calls).toEqual([
      {
        op: "upsert",
        row: { user_id: "user-1", endpoint: "https://push.test/e1", p256dh: "P-https://push.test/e1", auth: "A-https://push.test/e1" },
        opts: { onConflict: "endpoint" },
      },
    ]);
  });
  it("stays denied and stores nothing when the person says no", async () => {
    const b = stubBrowser({ request: "denied" });
    const { c, calls } = fakeDb();
    expect(await askAndSubscribe(c)).toEqual({ kind: "denied" });
    expect(b.subscribe).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
  it("stays askable when the prompt is dismissed (default)", async () => {
    stubBrowser({ request: "default" });
    const { c, calls } = fakeDb();
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(calls).toEqual([]);
  });
  it("does not ask again when permission is already denied", async () => {
    const b = stubBrowser({ permission: "denied" });
    expect(await askAndSubscribe(fakeDb().c)).toEqual({ kind: "denied" });
    expect(b.requestPermission).not.toHaveBeenCalled();
  });
  // finding 1, paths B and C: the surviving subscription must not read as ready without an account
  it("is signed-out, not ready, when a subscription survives and there is no session", async () => {
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const { c, calls } = fakeDb({ session: false });
    expect(await askAndSubscribe(c)).toEqual({ kind: "signed-out" });
    expect(b.subscribe).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
  it("is signed-out, not ready, when a subscription survives and no backend is configured", async () => {
    stubBrowser({ permission: "granted", existing: MINE });
    expect(await askAndSubscribe(null)).toEqual({ kind: "signed-out" });
  });
  // finding 1, path D: a throw must not fall back to the surviving subscription
  it("is askable, not ready, when storing the row throws while a subscription survives", async () => {
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const { c } = fakeDb({ upsertThrows: true });
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(b.sub.current?.endpoint).toBe(MINE); // pre-existing: left alone
  });
  it("a subscription made by this call is unsubscribed when storing its row throws", async () => {
    const b = stubBrowser();
    const { c } = fakeDb({ upsertThrows: true });
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(b.subscribe).toHaveBeenCalledTimes(1);
    expect(b.sub.current).toBeNull(); // really gone, not just reported askable
  });
  it("a refused row for a subscription made by this call retries a stubborn unsubscribe once", async () => {
    const b = stubBrowser();
    const unsub = vi.fn(async () => false);
    b.subscribe.mockImplementationOnce(async () => {
      const sub = { endpoint: "https://push.test/stuck", toJSON: () => ({ keys: { p256dh: "p", auth: "a" } }), unsubscribe: unsub };
      b.sub.current = sub;
      return sub;
    });
    const { c } = fakeDb({ upsertErrors: [{ code: "08006", message: "connection" }] });
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(unsub).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledWith("push unsubscribe did not take", "https://push.test/stuck");
  });
  it("heals a first unsubscribe refusal with the retry", async () => {
    const b = stubBrowser();
    let n = 0;
    b.subscribe.mockImplementationOnce(async () => {
      const sub = {
        endpoint: "https://push.test/flaky",
        toJSON: () => ({ keys: { p256dh: "p", auth: "a" } }),
        unsubscribe: async () => (++n > 1 ? ((b.sub.current = null), true) : false),
      };
      b.sub.current = sub;
      return sub;
    });
    const { c } = fakeDb({ upsertErrors: [{ code: "08006", message: "connection" }] });
    await askAndSubscribe(c);
    expect(b.sub.current).toBeNull();
  });
  it("is askable, not ready, when the row is refused for another reason, and keeps a working subscription", async () => {
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const { c, calls } = fakeDb({ upsertErrors: [{ code: "08006", message: "connection" }] });
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(calls).toHaveLength(1);
    expect(b.sub.current?.endpoint).toBe(MINE);
  });
  it("a subscription it just made, whose row was refused, is unsubscribed and never rotated", async () => {
    const b = stubBrowser();
    const { c, calls } = fakeDb({ upsertErrors: [{ code: "42501", message: "rls" }] });
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(calls).toHaveLength(1);
    expect(b.subscribe).toHaveBeenCalledTimes(1);
    expect(b.sub.current).toBeNull();
  });
  it("a pre-existing endpoint held by another account gets a fresh subscription and one retry", async () => {
    const b = stubBrowser({ permission: "granted", existing: "https://push.test/old" });
    const { c, calls } = fakeDb({ upsertErrors: [{ code: "23505", message: "duplicate key" }] });
    expect(await askAndSubscribe(c)).toEqual({ kind: "ready", endpoint: "https://push.test/e1" });
    expect(calls.map((x) => x.row?.endpoint)).toEqual(["https://push.test/old", "https://push.test/e1"]);
    expect(b.sub.current?.endpoint).toBe("https://push.test/e1");
  });
  it("rotates a pre-existing endpoint on an RLS refusal too (an upsert onto a hidden row)", async () => {
    stubBrowser({ permission: "granted", existing: "https://push.test/old" });
    const { c, calls } = fakeDb({ upsertErrors: [{ code: "42501", message: "rls" }] });
    expect(await askAndSubscribe(c)).toEqual({ kind: "ready", endpoint: "https://push.test/e1" });
    expect(calls).toHaveLength(2);
  });
  it("retries only once, then leaves nothing subscribed and is not ready", async () => {
    const b = stubBrowser({ permission: "granted", existing: "https://push.test/old" });
    const dup = { code: "23505", message: "duplicate" };
    const { c, calls } = fakeDb({ upsertErrors: [dup, dup, dup] });
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(calls).toHaveLength(2);
    expect(b.sub.current).toBeNull();
  });
  it("does not go on when the old subscription would not unsubscribe", async () => {
    const b = stubBrowser({ permission: "granted", existing: "https://push.test/old", stuck: true });
    const { c, calls } = fakeDb({ upsertErrors: [{ code: "23505", message: "duplicate" }] });
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(calls).toHaveLength(1);
    expect(b.subscribe).not.toHaveBeenCalled();
  });
  it("does not retry on an unrelated error", async () => {
    stubBrowser();
    const { c, calls } = fakeDb({ upsertErrors: [{ code: "08006", message: "connection" }] });
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(calls).toHaveLength(1);
  });
  it("does not prompt when the VAPID key is missing", async () => {
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", "");
    const b = stubBrowser();
    expect(await askAndSubscribe(fakeDb().c)).toEqual({ kind: "unsupported" });
    expect(b.requestPermission).not.toHaveBeenCalled();
  });
  it("never stores a row with empty keys: the subscription is dropped, not ready", async () => {
    const b = stubBrowser();
    b.subscribe.mockImplementationOnce(async () => {
      const sub = {
        endpoint: "https://push.test/nokeys",
        toJSON: () => ({ endpoint: "https://push.test/nokeys" }),
        unsubscribe: async () => ((b.sub.current = null), true),
      };
      b.sub.current = sub;
      return sub;
    });
    const { c, calls } = fakeDb();
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(calls).toEqual([]);
    expect(b.sub.current).toBeNull(); // the keyless subscription is really gone
  });
  it("does not hang, and does not prompt, when no service worker is registered", async () => {
    const b = stubBrowser();
    vi.stubGlobal("navigator", {
      userAgent: "x",
      maxTouchPoints: 0,
      serviceWorker: { getRegistration: async () => undefined, ready: new Promise(() => {}) },
    });
    expect(await askAndSubscribe(fakeDb().c)).toEqual({ kind: "unsupported" });
    expect(b.requestPermission).not.toHaveBeenCalled(); // a spent grant with nothing to subscribe on is a wasted prompt
  });
  it("does not rotate a working subscription when an RLS refusal is really an expired token", async () => {
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const { c, calls } = fakeDb({ upsertErrors: [{ code: "42501", message: "rls" }], tokenExpired: true });
    expect(await askAndSubscribe(c)).toEqual({ kind: "askable" });
    expect(calls).toHaveLength(1);
    expect(b.subscribe).not.toHaveBeenCalled();
    expect(b.sub.current?.endpoint).toBe(MINE);
  });
});

describe("dropDevice", () => {
  it("deletes the row and unsubscribes, so the two go together", async () => {
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const { c, calls } = fakeDb();
    await dropDevice(MINE, c);
    expect(calls).toEqual([{ op: "delete", eq: ["endpoint", MINE] }]);
    expect(b.sub.current).toBeNull();
  });
  it("warns about the { error } a refused delete returns, and still unsubscribes", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const { c } = fakeDb({ deleteError: { code: "42501", message: "rls" } });
    await dropDevice(MINE, c);
    expect(warn).toHaveBeenCalledWith("push row delete failed", expect.objectContaining({ code: "42501" }));
    expect(b.sub.current).toBeNull();
  });
  it("still unsubscribes when the delete throws (offline)", async () => {
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const c = { from: () => ({ delete: () => ({ eq: async () => { throw new Error("offline"); } }) }) } as unknown as SupabaseClient;
    await dropDevice(MINE, c);
    expect(b.sub.current).toBeNull();
  });
  it("retries a refused unsubscribe once, so the subscription does not outlive the sign-out", async () => {
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const real = b.sub.current!;
    let n = 0;
    b.sub.current = { ...real, unsubscribe: async () => (++n > 1 ? ((b.sub.current = null), true) : false) };
    await dropDevice(MINE, fakeDb().c);
    expect(b.sub.current).toBeNull();
  });
  it("warns when the subscription would not unsubscribe", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubBrowser({ permission: "granted", existing: MINE, stuck: true });
    await dropDevice(MINE, fakeDb().c);
    expect(warn).toHaveBeenCalledWith("push unsubscribe did not take", MINE);
  });
});

describe("dropThisDevice", () => {
  it("deletes this device's own row and unsubscribes it", async () => {
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const { c, calls } = fakeDb();
    await dropThisDevice(c);
    expect(calls).toEqual([{ op: "delete", eq: ["endpoint", MINE] }]);
    expect(b.sub.current).toBeNull();
  });

  it("drops the row of a device whose permission was revoked, not only a ready one", async () => {
    // pushState calls that device "denied" and names no endpoint; the row is still there to go
    const b = stubBrowser({ permission: "denied", existing: MINE });
    const { c, calls } = fakeDb();
    await dropThisDevice(c);
    expect(calls).toEqual([{ op: "delete", eq: ["endpoint", MINE] }]);
    expect(b.sub.current).toBeNull();
  });

  it("does nothing, and does not throw, on a device that never subscribed", async () => {
    stubBrowser({ permission: "default" });
    const { c, calls } = fakeDb();
    await expect(dropThisDevice(c)).resolves.toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("does not throw where there is no service worker at all", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 Chrome", maxTouchPoints: 0 });
    await expect(dropThisDevice(fakeDb().c)).resolves.toBeUndefined();
  });

  it("does not throw when the server cannot be reached", async () => {
    const b = stubBrowser({ permission: "granted", existing: MINE });
    const c = { from: () => ({ delete: () => ({ eq: async () => { throw new Error("offline"); } }) }) } as unknown as SupabaseClient;
    await expect(dropThisDevice(c)).resolves.toBeUndefined();
    expect(b.sub.current).toBeNull(); // the subscription still goes: nothing can be sent to it now
  });
});

describe("urlBase64ToBytes", () => {
  it("decodes base64url without padding", () => {
    expect(Array.from(urlBase64ToBytes("-_8"))).toEqual([0xfb, 0xff]);
    expect(Array.from(urlBase64ToBytes("AQID"))).toEqual([1, 2, 3]);
  });
});
