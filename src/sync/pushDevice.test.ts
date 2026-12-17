// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./client", () => ({ supabase: null }));

import { askAndSubscribe, dropDevice, pushState, urlBase64ToBytes, __setClientForTests } from "./pushDevice";

const KEY = "BPhY-_x0"; // base64url, 6 bytes once decoded
const KEY_BYTES = [4, 248, 88, 251, 252, 116]; // BPhY-_x0 decoded
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15";

type FakeSub = { endpoint: string; toJSON: () => unknown; unsubscribe: () => Promise<boolean> };
const mkSub = (endpoint: string, sub: { current: FakeSub | null }): FakeSub => ({
  endpoint,
  toJSON: () => ({ endpoint, keys: { p256dh: "P-" + endpoint, auth: "A-" + endpoint } }),
  unsubscribe: async () => {
    sub.current = null;
    return true;
  },
});

// a stand-in service worker: subscribe() hands out endpoint-1, endpoint-2, ... like a browser would after unsubscribe()
function stubBrowser(opts: { permission?: NotificationPermission; request?: NotificationPermission; existing?: string } = {}) {
  const sub: { current: FakeSub | null } = { current: null };
  let n = 0;
  if (opts.existing) sub.current = mkSub(opts.existing, sub);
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

type Call = { op: string; row?: Record<string, unknown>; eq?: [string, string] };
function fakeDb(upsertErrors: { code: string; message: string }[] = []) {
  const calls: Call[] = [];
  const errors = [...upsertErrors];
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "user-1" } } } }) },
    from: (table: string) => {
      expect(table).toBe("push_subscriptions");
      return {
        upsert: async (row: Record<string, unknown>) => {
          calls.push({ op: "upsert", row });
          return { error: errors.shift() ?? null };
        },
        delete: () => ({
          eq: async (col: string, val: string) => {
            calls.push({ op: "delete", eq: [col, val] });
            return { error: null };
          },
        }),
      };
    },
  };
  __setClientForTests(client as never);
  return calls;
}

beforeEach(() => {
  vi.stubEnv("VITE_VAPID_PUBLIC_KEY", KEY);
  fakeDb();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  __setClientForTests(null);
});

describe("pushState", () => {
  it("is unsupported without a service worker", async () => {
    stubBrowser();
    vi.stubGlobal("navigator", { userAgent: "x", maxTouchPoints: 0 });
    expect(await pushState()).toEqual({ kind: "unsupported" });
  });
  it("is unsupported when a desktop browser has no push at all", async () => {
    stubBrowser();
    vi.stubGlobal("Notification", undefined);
    delete (globalThis as { Notification?: unknown }).Notification;
    expect(await pushState()).toEqual({ kind: "unsupported" });
  });
  it("is needs-install on an iPhone tab, where Notification is missing", async () => {
    stubBrowser();
    vi.stubGlobal("navigator", { ...navigator, userAgent: PHONE });
    delete (globalThis as { Notification?: unknown }).Notification;
    expect(await pushState()).toEqual({ kind: "needs-install" });
  });
  it("is askable when permission is default", async () => {
    const b = stubBrowser({ permission: "default" });
    expect(await pushState()).toEqual({ kind: "askable" });
    expect(b.requestPermission).not.toHaveBeenCalled(); // never asks
  });
  it("is askable when permission is granted but nothing is subscribed yet", async () => {
    stubBrowser({ permission: "granted" });
    expect(await pushState()).toEqual({ kind: "askable" });
  });
  it("is denied when permission is denied", async () => {
    stubBrowser({ permission: "denied" });
    expect(await pushState()).toEqual({ kind: "denied" });
  });
  it("is ready with the endpoint when a subscription already exists", async () => {
    stubBrowser({ permission: "granted", existing: "https://push.test/mine" });
    expect(await pushState()).toEqual({ kind: "ready", endpoint: "https://push.test/mine" });
  });
  it("is denied, not ready, when permission was revoked after subscribing", async () => {
    stubBrowser({ permission: "denied", existing: "https://push.test/mine" });
    expect(await pushState()).toEqual({ kind: "denied" });
  });
});

describe("askAndSubscribe", () => {
  it("subscribes with the VAPID key and stores the row", async () => {
    const b = stubBrowser();
    const calls = fakeDb();
    const s = await askAndSubscribe();
    expect(s).toEqual({ kind: "ready", endpoint: "https://push.test/e1" });
    expect(b.requestPermission).toHaveBeenCalledTimes(1);
    const arg = b.subscribe.mock.calls[0][0] as { userVisibleOnly: boolean; applicationServerKey: Uint8Array };
    expect(arg.userVisibleOnly).toBe(true);
    expect(Array.from(arg.applicationServerKey)).toEqual(KEY_BYTES);
    expect(calls).toEqual([
      { op: "upsert", row: { user_id: "user-1", endpoint: "https://push.test/e1", p256dh: "P-https://push.test/e1", auth: "A-https://push.test/e1" } },
    ]);
  });
  it("stays denied and stores nothing when the person says no", async () => {
    const b = stubBrowser({ request: "denied" });
    const calls = fakeDb();
    expect(await askAndSubscribe()).toEqual({ kind: "denied" });
    expect(b.subscribe).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
  it("stays askable when the prompt is dismissed (default)", async () => {
    stubBrowser({ request: "default" });
    const calls = fakeDb();
    expect(await askAndSubscribe()).toEqual({ kind: "askable" });
    expect(calls).toEqual([]);
  });
  it("does not ask again when permission is already denied", async () => {
    const b = stubBrowser({ permission: "denied" });
    expect(await askAndSubscribe()).toEqual({ kind: "denied" });
    expect(b.requestPermission).not.toHaveBeenCalled();
  });
  it("a duplicate endpoint (another account's row) gets a fresh subscription and one retry", async () => {
    const b = stubBrowser({ permission: "granted", existing: "https://push.test/old" });
    const calls = fakeDb([{ code: "23505", message: "duplicate key value violates unique constraint" }]);
    const s = await askAndSubscribe();
    expect(s).toEqual({ kind: "ready", endpoint: "https://push.test/e1" });
    expect(calls.map((c) => c.row?.endpoint)).toEqual(["https://push.test/old", "https://push.test/e1"]);
    expect(b.sub.current?.endpoint).toBe("https://push.test/e1"); // the old subscription was dropped
  });
  it("also rotates on an RLS refusal, which is how an upsert onto another person's row fails", async () => {
    stubBrowser({ permission: "granted", existing: "https://push.test/old" });
    const calls = fakeDb([{ code: "42501", message: "new row violates row-level security policy" }]);
    expect(await askAndSubscribe()).toEqual({ kind: "ready", endpoint: "https://push.test/e1" });
    expect(calls).toHaveLength(2);
  });
  it("retries only once, then leaves this device not ready and no subscription behind", async () => {
    const b = stubBrowser();
    const dup = { code: "23505", message: "duplicate" };
    const calls = fakeDb([dup, dup, dup]);
    const s = await askAndSubscribe();
    expect(calls).toHaveLength(2);
    expect(s).toEqual({ kind: "askable" });
    expect(b.sub.current).toBeNull();
  });
  it("does not retry on an unrelated error, and does not report ready", async () => {
    const b = stubBrowser();
    const calls = fakeDb([{ code: "08006", message: "connection" }]);
    expect(await askAndSubscribe()).toEqual({ kind: "askable" });
    expect(calls).toHaveLength(1);
    expect(b.sub.current).toBeNull();
  });
  it("needs a signed-in person: nothing is subscribed or stored signed out", async () => {
    const b = stubBrowser();
    const calls = fakeDb();
    __setClientForTests({ auth: { getSession: async () => ({ data: { session: null } }) } } as never);
    expect(await askAndSubscribe()).toEqual({ kind: "askable" });
    expect(b.subscribe).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

describe("dropDevice", () => {
  it("deletes the row and unsubscribes, so the two go together", async () => {
    const b = stubBrowser({ permission: "granted", existing: "https://push.test/mine" });
    const calls = fakeDb();
    await dropDevice("https://push.test/mine");
    expect(calls).toEqual([{ op: "delete", eq: ["endpoint", "https://push.test/mine"] }]);
    expect(b.sub.current).toBeNull();
  });
  it("still unsubscribes when the delete fails (signed out, offline)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const b = stubBrowser({ permission: "granted", existing: "https://push.test/mine" });
    __setClientForTests({
      from: () => ({ delete: () => ({ eq: async () => { throw new Error("offline"); } }) }),
    } as never);
    await dropDevice("https://push.test/mine");
    expect(b.sub.current).toBeNull();
  });
});

describe("urlBase64ToBytes", () => {
  it("decodes base64url without padding", () => {
    expect(Array.from(urlBase64ToBytes("-_8"))).toEqual([0xfb, 0xff]);
    expect(Array.from(urlBase64ToBytes("AQID"))).toEqual([1, 2, 3]);
  });
});
