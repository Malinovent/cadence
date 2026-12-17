import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as A from "../lib/actions";
import * as T from "../lib/tasks";
import { META_KEY } from "../lib/meta";
import { defaultData, type CadenceData } from "../lib/model";
import type { StorageLike } from "../lib/storage";
import { createCadenceStore, type CadenceStore } from "../state/store";
import { createSyncEngine, SyncError, type RawRow, type SyncClient, type SyncEngine, type SyncSession } from "./engine";

const U1: SyncSession = { userId: "user-1", email: "me@example.com" };
const U2: SyncSession = { userId: "user-2", email: "other@example.com" };
const REDIRECT = "https://example.test/cadence/";

const memStorage = (init: Record<string, string> = {}): StorageLike => {
  const map = new Map(Object.entries(init));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

const withBlock = (d: CadenceData = defaultData(), id = "b1", day = 1): CadenceData =>
  A.placeBlock(d, 0, "work", day, 9 * 60, undefined, { uid: () => id });

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// In-memory backend with the same last-write-wins rule as push_state in supabase/schema.sql.
class FakeBackend implements SyncClient {
  rows = new Map<string, RawRow>();
  session: SyncSession | null = null;
  online = true;
  failWith: SyncError | null = null; // next network calls throw this
  holdPush = false; // pushes wait until release()
  pushes: { data: CadenceData; updatedAt: number }[] = [];
  pulls = 0;
  inFlight = 0;
  maxInFlight = 0;
  signUps: { email: string; redirectTo: string }[] = [];
  resets: { email: string; redirectTo: string }[] = [];
  passwordSet: string[] = [];
  pro = true; // the signed-in email has Pro (sync)
  proChecks = 0;
  oauth: { provider: string; redirectTo: string }[] = [];
  private authCbs = new Set<(s: SyncSession | null, recovery: boolean) => void>();
  private held: (() => void)[] = [];

  release() {
    const h = this.held;
    this.held = [];
    h.forEach((f) => f());
  }
  emitAuth(s: SyncSession | null, recovery = false) {
    this.session = s;
    this.authCbs.forEach((cb) => cb(s, recovery));
  }
  private check() {
    if (!this.online) throw new SyncError("network", "Failed to fetch");
    if (this.failWith) throw this.failWith;
  }

  async getSession() {
    return this.session;
  }
  onAuthChange(cb: (s: SyncSession | null, recovery: boolean) => void) {
    this.authCbs.add(cb);
    return () => void this.authCbs.delete(cb);
  }
  async signInPassword(email: string, password: string) {
    this.check();
    if (password !== "correct horse") throw new SyncError("bad_credentials", "Invalid login credentials");
    const s = email === U2.email ? U2 : U1;
    this.session = s;
    return s;
  }
  async signUp(email: string, _password: string, redirectTo: string) {
    this.check();
    this.signUps.push({ email, redirectTo });
  }
  async sendReset(email: string, redirectTo: string) {
    this.check();
    this.resets.push({ email, redirectTo });
  }
  async setPassword(password: string) {
    this.check();
    this.passwordSet.push(password);
  }
  async signInWith(provider: "google" | "apple", redirectTo: string) {
    this.check();
    this.oauth.push({ provider, redirectTo });
  }
  async isPro() {
    this.check();
    this.proChecks++;
    return this.pro;
  }
  async signOut() {
    this.emitAuth(null);
  }
  deleted: string[] = [];
  async deleteAccount() {
    this.check();
    const uid = this.session!.userId;
    this.rows.delete(uid);
    this.deleted.push(uid);
  }
  async pull(userId: string) {
    this.pulls++;
    await Promise.resolve();
    this.check();
    const r = this.rows.get(userId);
    return r ? clone(r) : null;
  }
  async push(data: CadenceData, updatedAt: number) {
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.holdPush) await new Promise<void>((res) => this.held.push(res));
      else await Promise.resolve();
      this.check();
      this.pushes.push({ data: clone(data), updatedAt });
      const uid = this.session!.userId;
      const cur = this.rows.get(uid);
      if (!cur || cur.updatedAt < updatedAt) this.rows.set(uid, { data: clone(data), updatedAt });
      return clone(this.rows.get(uid)!);
    } finally {
      this.inFlight--;
    }
  }
}

let backend: FakeBackend;
let store: CadenceStore;
let engine: SyncEngine;
let clock: number;
let online: boolean;

const setup = (
  opts: { local?: CadenceData; meta?: object; session?: SyncSession | null; dropDevice?: () => Promise<void> } = {},
) => {
  const init: Record<string, string> = {};
  if (opts.local) {
    for (const k of ["cats", "weeks", "templates", "history", "streaks", "tasks"] as const)
      init[`cadence:${k}`] = JSON.stringify(opts.local[k]);
  }
  if (opts.meta) init[META_KEY] = JSON.stringify(opts.meta);
  store = createCadenceStore({ storage: memStorage(init), now: () => clock });
  backend.session = opts.session === undefined ? U1 : opts.session;
  engine = createSyncEngine({
    client: backend,
    store,
    redirectTo: REDIRECT,
    now: () => clock,
    isOnline: () => online,
    dropDevice: opts.dropDevice,
  });
  engine.start();
};

const flush = () => vi.advanceTimersByTimeAsync(0);
const edit = (fn: (d: CadenceData) => CadenceData) => {
  clock += 1000;
  store.edit(fn);
};

beforeEach(() => {
  vi.useFakeTimers();
  backend = new FakeBackend();
  clock = 1_000_000;
  online = true;
});
afterEach(() => {
  engine?.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("sync engine: launch", () => {
  it("a stale device opening: tasks coming back from ended blocks never beat the newer account copy", async () => {
    const opened = new Date(2026, 10, 6, 9); // Friday; the block below ended Tuesday
    const local: CadenceData = {
      ...defaultData(),
      weeks: [
        [
          {
            id: "b1",
            catIds: ["work"],
            day: 1,
            start: 540,
            mins: 60,
            label: "",
            desc: "",
            done: false,
          },
        ],
        [],
      ],
      tasks: [
        {
          id: "t",
          name: "t",
          catId: null,
          blockId: "b1",
          attachedAt: 1,
          done: false,
          order: 0,
          createdAt: 1,
        },
      ],
    };
    const newer = {
      ...defaultData(),
      templates: [{ id: "tp", name: "From the laptop", blocks: [] }],
    };
    backend.rows.set(U1.userId, { data: clone(newer), updatedAt: 900 });
    setup({ local, meta: { updatedAt: 500, syncedAt: 500, userId: U1.userId } });
    store.adjust((d) => T.returnEnded(d, opened)); // what the app does on opening, before the pull lands
    expect(store.getSnapshot().data.tasks[0].returnedFrom).toBe(1);
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(backend.pushes).toHaveLength(0);
    expect(store.getSnapshot().data.templates[0].name).toBe("From the laptop");
    expect(store.getSnapshot().meta.updatedAt).toBe(900);
  });

  it("an automatic change on an up-to-date device pushes nothing by itself; the next real edit carries it", async () => {
    const opened = new Date(2026, 10, 6, 9);
    const local: CadenceData = {
      ...defaultData(),
      weeks: [[{ id: "b1", catIds: ["work"], day: 1, start: 540, mins: 60, label: "", desc: "", done: false }], []],
      tasks: [{ id: "t", name: "t", catId: null, blockId: "b1", attachedAt: 1, done: false, order: 0, createdAt: 1 }],
    };
    backend.rows.set(U1.userId, { data: clone(local), updatedAt: 500 });
    setup({ local, meta: { updatedAt: 500, syncedAt: 500, userId: U1.userId } });
    await flush();
    store.adjust((d) => T.returnEnded(d, opened));
    await vi.advanceTimersByTimeAsync(5000);
    expect(backend.pushes).toHaveLength(0);
    expect(engine.getState().status).toBe("synced");
    edit((d) => T.addTask(d, "Next", { uid: () => "t2", now: () => clock }));
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    expect(backend.pushes).toHaveLength(1);
    expect(backend.pushes[0].data.tasks.find((x) => x.id === "t")?.returnedFrom).toBe(1); // new tasks go on top
  });

  it("signed out: local only, nothing is sent", async () => {
    setup({ session: null });
    await flush();
    expect(engine.getState()).toMatchObject({ configured: true, ready: true, session: null, status: "local" });
    edit((d) => withBlock(d));
    await vi.advanceTimersByTimeAsync(5000);
    expect(backend.pulls).toBe(0);
    expect(backend.pushes).toHaveLength(0);
  });

  it("restores the session, pulls, and uploads local when the account has no row", async () => {
    setup({ local: withBlock(), meta: { updatedAt: 500, syncedAt: null, userId: null } });
    await flush();
    expect(backend.pulls).toBe(1);
    expect(backend.pushes).toHaveLength(1);
    expect(backend.rows.get(U1.userId)!.updatedAt).toBe(500);
    expect(store.getSnapshot().meta).toEqual({ updatedAt: 500, syncedAt: 500, userId: U1.userId });
    expect(engine.getState()).toMatchObject({ ready: true, session: U1, status: "synced", conflict: null });
  });

  it("applies a newer server copy on launch without counting it as an edit", async () => {
    const server = withBlock(defaultData(), "srv");
    backend.rows.set(U1.userId, { data: clone(server), updatedAt: 9_000_000 });
    setup({ local: withBlock(), meta: { updatedAt: 500, syncedAt: 500, userId: U1.userId } });
    await flush();
    expect(store.getSnapshot().data.weeks[0].map((b) => b.id)).toEqual(["srv"]);
    expect(store.getSnapshot().meta).toEqual({ updatedAt: 9_000_000, syncedAt: 9_000_000, userId: U1.userId });
    expect(backend.pushes).toHaveLength(0);
    expect(engine.getState().status).toBe("synced");
  });

  it("first sign-in with an empty device takes the account's schedule silently", async () => {
    backend.rows.set(U1.userId, { data: clone(withBlock(defaultData(), "srv")), updatedAt: 10 });
    setup();
    await flush();
    expect(store.getSnapshot().data.weeks[0].map((b) => b.id)).toEqual(["srv"]);
    expect(engine.getState().conflict).toBeNull();
    expect(backend.pushes).toHaveLength(0);
  });
});

describe("sync engine: pushing edits", () => {
  const synced = async () => {
    backend.rows.set(U1.userId, { data: clone(defaultData()), updatedAt: 500 });
    setup({ meta: { updatedAt: 500, syncedAt: 500, userId: U1.userId } });
    await flush();
    expect(engine.getState().status).toBe("synced");
  };

  it("debounces 1.5s after the last edit and sends the latest copy once", async () => {
    await synced();
    edit((d) => withBlock(d, "a", 0));
    expect(engine.getState().status).toBe("syncing");
    await vi.advanceTimersByTimeAsync(1000);
    edit((d) => withBlock(d, "b", 2));
    await vi.advanceTimersByTimeAsync(1499);
    expect(backend.pushes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(backend.pushes).toHaveLength(1);
    expect(backend.pushes[0].data.weeks[0].map((b) => b.id)).toEqual(["a", "b"]);
    expect(backend.pushes[0].updatedAt).toBe(clock);
    expect(store.getSnapshot().meta.syncedAt).toBe(clock);
    expect(engine.getState().status).toBe("synced");
  });

  it("pushes a task edit like any other edit", async () => {
    await synced();
    edit((d) => T.addTask(d, "Buy milk", { uid: () => "t1", now: () => clock }));
    expect(engine.getState().status).toBe("syncing");
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    expect(backend.pushes).toHaveLength(1);
    expect(backend.pushes[0].data.tasks).toEqual([
      { id: "t1", name: "Buy milk", catId: null, done: false, order: 0, createdAt: clock },
    ]);
    expect(engine.getState().status).toBe("synced");
    store.edit((d) => T.toggleTask(d, "missing"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(backend.pushes).toHaveLength(1);
  });

  it("does not push a no-op action", async () => {
    await synced();
    store.edit((d) => A.moveBlock(d, 0, "missing", 0, 0));
    await vi.advanceTimersByTimeAsync(3000);
    expect(backend.pushes).toHaveLength(0);
  });

  it("never runs two pushes at once; edits during a push are sent right after", async () => {
    await synced();
    backend.holdPush = true;
    edit((d) => withBlock(d, "a", 0));
    await vi.advanceTimersByTimeAsync(1500);
    expect(backend.inFlight).toBe(1);
    edit((d) => withBlock(d, "b", 2));
    await vi.advanceTimersByTimeAsync(1500);
    edit((d) => withBlock(d, "c", 3));
    await vi.advanceTimersByTimeAsync(1500);
    expect(backend.inFlight).toBe(1); // still only the first
    backend.holdPush = false;
    backend.release();
    await flush();
    await vi.advanceTimersByTimeAsync(1500);
    expect(backend.maxInFlight).toBe(1);
    expect(backend.pushes).toHaveLength(2); // coalesced: a, then a+b+c
    expect(backend.pushes[1].data.weeks[0].map((b) => b.id)).toEqual(["a", "b", "c"]);
    expect(store.getSnapshot().meta.syncedAt).toBe(store.getSnapshot().meta.updatedAt);
    expect(engine.getState().status).toBe("synced");
  });

  it("losing last-write-wins applies the server's newer copy", async () => {
    await synced();
    edit((d) => withBlock(d, "mine", 0));
    // meanwhile another device wrote a later copy
    backend.rows.set(U1.userId, { data: clone(withBlock(defaultData(), "theirs", 4)), updatedAt: clock + 60_000 });
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    expect(backend.pushes).toHaveLength(1);
    expect(store.getSnapshot().data.weeks[0].map((b) => b.id)).toEqual(["theirs"]);
    expect(store.getSnapshot().meta).toMatchObject({ updatedAt: clock + 60_000, syncedAt: clock + 60_000 });
    expect(engine.getState().status).toBe("synced");
    // the next edit beats that copy even though the local clock is behind it
    edit((d) => withBlock(d, "after", 5));
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    expect(backend.rows.get(U1.userId)!.data).toMatchObject({
      weeks: [expect.arrayContaining([expect.objectContaining({ id: "after" })]), []],
    });
  });

  it("offline: keeps edits local, shows offline, then syncs on online", async () => {
    await synced();
    online = false;
    engine.onOffline();
    expect(engine.getState().status).toBe("offline");
    edit((d) => withBlock(d, "a", 0));
    await vi.advanceTimersByTimeAsync(1500);
    expect(backend.pushes).toHaveLength(0);
    expect(engine.getState().status).toBe("offline");
    expect(store.getSnapshot().data.weeks[0]).toHaveLength(1);
    online = true;
    engine.onOnline();
    await flush();
    expect(backend.pushes).toHaveLength(1);
    expect(engine.getState().status).toBe("synced");
  });

  it("a failed fetch while the browser says online → offline; a server error → error; both retry", async () => {
    await synced();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    backend.failWith = new SyncError("network", "Failed to fetch");
    edit((d) => withBlock(d, "a", 0));
    await vi.advanceTimersByTimeAsync(1500);
    expect(engine.getState().status).toBe("offline");
    backend.failWith = new SyncError("failed", "500");
    engine.onVisible();
    await flush();
    expect(engine.getState().status).toBe("error");
    expect(store.getSnapshot().data.weeks[0]).toHaveLength(1); // never lose local edits
    backend.failWith = null;
    edit((d) => withBlock(d, "b", 2)); // the next edit retries
    await vi.advanceTimersByTimeAsync(1500);
    await flush();
    expect(engine.getState().status).toBe("synced");
    expect(backend.rows.get(U1.userId)!.data).toMatchObject({ weeks: [[{ id: "a" }, { id: "b" }], []] });
  });

  it("pulls on visibility and applies what another device saved", async () => {
    await synced();
    backend.rows.set(U1.userId, { data: clone(withBlock(defaultData(), "phone")), updatedAt: 700 });
    engine.onVisible();
    await flush();
    expect(store.getSnapshot().data.weeks[0].map((b) => b.id)).toEqual(["phone"]);
  });

  it("coalesces pull triggers that arrive while busy", async () => {
    await synced();
    const before = backend.pulls;
    engine.onVisible();
    engine.onOnline();
    engine.onVisible();
    await flush();
    expect(backend.pulls - before).toBe(2); // the running one + one queued
  });
});

describe("sync engine: first sign-in conflict", () => {
  const conflicted = async () => {
    backend.rows.set(U1.userId, { data: clone(withBlock(defaultData(), "srv", 4)), updatedAt: 800 });
    setup({ local: withBlock(defaultData(), "loc", 0), meta: { updatedAt: 900, syncedAt: null, userId: null } });
    await flush();
  };

  it("asks with both summaries and blocks push/pull until resolved", async () => {
    await conflicted();
    const st = engine.getState();
    expect(st.conflict).toEqual({
      local: { categories: 4, blocks: 1, templates: 0, sessions: 0, streaks: 0, tasks: 0 },
      server: { categories: 4, blocks: 1, templates: 0, sessions: 0, streaks: 0, tasks: 0 },
    });
    const pulls = backend.pulls;
    edit((d) => withBlock(d, "loc2", 2));
    expect(engine.getState().conflict!.local.blocks).toBe(2); // summary follows local edits
    await vi.advanceTimersByTimeAsync(5000);
    engine.onVisible();
    engine.onOnline();
    await flush();
    expect(backend.pushes).toHaveLength(0);
    expect(backend.pulls).toBe(pulls);
    expect(store.getSnapshot().meta.userId).toBeNull();
  });

  it("keep this device's: pushes local and wins even though the server copy was newer", async () => {
    backend.rows.set(U1.userId, { data: clone(withBlock(defaultData(), "srv", 4)), updatedAt: 5_000_000 });
    setup({ local: withBlock(defaultData(), "loc", 0), meta: { updatedAt: 900, syncedAt: null, userId: null } });
    await flush();
    expect(engine.getState().conflict).not.toBeNull();
    engine.resolveConflict("local");
    await flush();
    expect(backend.pushes).toHaveLength(1);
    expect(backend.rows.get(U1.userId)!.data).toMatchObject({ weeks: [[{ id: "loc" }], []] });
    expect(store.getSnapshot().meta).toMatchObject({ userId: U1.userId, syncedAt: 5_000_001 });
    expect(engine.getState()).toMatchObject({ conflict: null, status: "synced" });
  });

  it("use my account's: replaces local with the server copy", async () => {
    await conflicted();
    engine.resolveConflict("server");
    await flush();
    expect(store.getSnapshot().data.weeks[0].map((b) => b.id)).toEqual(["srv"]);
    expect(store.getSnapshot().meta).toEqual({ updatedAt: 800, syncedAt: 800, userId: U1.userId });
    expect(backend.pushes).toHaveLength(0);
    expect(engine.getState()).toMatchObject({ conflict: null, status: "synced" });
  });

  it("an empty account copy (another device's untouched defaults) is overwritten without asking", async () => {
    backend.rows.set(U1.userId, { data: clone(defaultData()), updatedAt: 5_000_000 });
    setup({ local: withBlock(), meta: { updatedAt: 900, syncedAt: null, userId: null } });
    await flush();
    expect(engine.getState().conflict).toBeNull();
    expect(backend.rows.get(U1.userId)!.data).toMatchObject({ weeks: [[{ id: "b1" }], []] });
    expect(store.getSnapshot().meta.userId).toBe(U1.userId);
  });

  it("identical content on both sides just marks synced", async () => {
    backend.rows.set(U1.userId, { data: clone(withBlock()), updatedAt: 300 });
    setup({ local: withBlock(), meta: { updatedAt: 900, syncedAt: null, userId: null } });
    await flush();
    expect(engine.getState()).toMatchObject({ conflict: null, status: "synced" });
    expect(store.getSnapshot().meta).toEqual({ updatedAt: 300, syncedAt: 300, userId: U1.userId });
    expect(backend.pushes).toHaveLength(0);
  });

  it("a failed first pull never lets a later edit push over the account copy; it looks again and asks", async () => {
    // a device used locally for weeks signs into an account whose copy is older and different
    backend.rows.set(U1.userId, { data: clone(withBlock(defaultData(), "srv", 4)), updatedAt: 400 });
    let failPulls = 1; // the first pull fails transiently (timeout, 500); later ones work
    const realPull = backend.pull.bind(backend);
    backend.pull = async (userId: string) => {
      if (failPulls > 0) {
        failPulls--;
        throw new SyncError("failed", "server error");
      }
      return realPull(userId);
    };
    setup({ local: withBlock(defaultData(), "loc", 0), meta: { updatedAt: 900, syncedAt: null, userId: null } });
    await flush(); // Pro answers yes, then the first pull fails
    expect(engine.getState().status).toBe("error");
    edit((d) => withBlock(d, "loc2", 2)); // a user edit arms the push timer
    await vi.advanceTimersByTimeAsync(5000);
    await flush();
    expect(backend.pushes).toHaveLength(0); // the account copy survives
    expect(backend.rows.get(U1.userId)!.data).toMatchObject({ weeks: [[{ id: "srv" }], []] });
    expect(engine.getState().conflict).not.toBeNull(); // the first-sign-in question is asked instead
  });
});

describe("sync engine: auth", () => {
  it("signIn with a password signs in and pulls; a wrong one says so", async () => {
    setup({ session: null, local: withBlock() });
    await flush();
    expect(await engine.signIn("me@example.com", "nope")).toEqual({
      ok: false,
      reason: "bad_credentials",
    });
    expect(engine.getState().session).toBeNull();
    expect(await engine.signIn("  me@example.com ", "correct horse")).toEqual({
      ok: true,
    });
    await flush();
    expect(engine.getState().session).toEqual(U1);
    expect(backend.pulls).toBe(1);
    expect(backend.rows.get(U1.userId)).toBeDefined(); // first upload
  });

  it("signUp passes the redirect URL and doesn't sign in (the email is confirmed first)", async () => {
    setup({ session: null });
    await flush();
    expect(await engine.signUp(" new@example.com ", "correct horse")).toEqual({
      ok: true,
    });
    expect(backend.signUps).toEqual([{ email: "new@example.com", redirectTo: REDIRECT }]);
    expect(engine.getState().session).toBeNull();
  });

  it("sendReset passes the redirect URL; reports offline and rate limits", async () => {
    setup({ session: null });
    await flush();
    expect(await engine.sendReset("me@example.com")).toEqual({ ok: true });
    expect(backend.resets).toEqual([{ email: "me@example.com", redirectTo: REDIRECT }]);
    backend.online = false;
    expect(await engine.sendReset("me@example.com")).toEqual({
      ok: false,
      reason: "offline",
    });
    backend.online = true;
    backend.failWith = new SyncError("rate_limited", "too many");
    expect(await engine.sendReset("me@example.com")).toEqual({
      ok: false,
      reason: "rate_limited",
    });
  });

  it("arriving from a reset link sets recovery until a new password is saved", async () => {
    setup({ session: null });
    await flush();
    expect(engine.getState().recovery).toBe(false);
    backend.emitAuth(U1, true);
    await flush();
    expect(engine.getState()).toMatchObject({ recovery: true, session: U1 });
    backend.failWith = new SyncError("weak_password", "weak");
    expect(await engine.setPassword("short")).toEqual({
      ok: false,
      reason: "weak_password",
    });
    expect(engine.getState().recovery).toBe(true);
    backend.failWith = null;
    expect(await engine.setPassword("correct horse")).toEqual({ ok: true });
    expect(backend.passwordSet).toEqual(["correct horse"]);
    expect(engine.getState().recovery).toBe(false);
  });

  it("a magic-link sign-in (auth event) triggers a pull once, even if repeated", async () => {
    setup({ session: null });
    await flush();
    backend.emitAuth(U1);
    backend.emitAuth(U1); // e.g. SIGNED_IN then TOKEN_REFRESHED
    await flush();
    expect(backend.pulls).toBe(1);
    expect(engine.getState().session).toEqual(U1);
  });

  it("delete my account: the server copy goes, this device keeps its weeks, signed out", async () => {
    setup({ local: withBlock() });
    await flush();
    expect(backend.rows.has(U1.userId)).toBe(true);
    const r = await engine.deleteAccount();
    await flush();
    expect(r).toEqual({ ok: true });
    expect(backend.rows.has(U1.userId)).toBe(false);
    expect(backend.deleted).toEqual([U1.userId]);
    expect(engine.getState()).toMatchObject({ session: null, status: "local" });
    expect(store.getSnapshot().data.weeks[0]).toHaveLength(1);
    expect(store.getSnapshot().meta).toMatchObject({ userId: null, syncedAt: null });
    edit((d) => withBlock(d, "x", 3));
    await vi.advanceTimersByTimeAsync(5000);
    expect(backend.rows.has(U1.userId)).toBe(false); // nothing re-creates it
  });

  it("delete my account offline: nothing changes, still signed in", async () => {
    setup({ local: withBlock() });
    await flush();
    backend.online = false;
    const r = await engine.deleteAccount();
    expect(r).toEqual({ ok: false, reason: "offline" });
    expect(engine.getState().session).toEqual(U1);
    expect(backend.rows.has(U1.userId)).toBe(true);
  });

  it("sign out keeps local data, forgets the account, and stops syncing", async () => {
    setup({ local: withBlock() });
    await flush();
    expect(engine.getState().status).toBe("synced");
    await engine.signOut();
    await flush();
    expect(engine.getState()).toMatchObject({ session: null, status: "local" });
    expect(store.getSnapshot().data.weeks[0]).toHaveLength(1);
    expect(store.getSnapshot().meta).toMatchObject({ userId: null, syncedAt: null });
    const pushes = backend.pushes.length;
    edit((d) => withBlock(d, "x", 3));
    await vi.advanceTimersByTimeAsync(5000);
    engine.onVisible();
    await flush();
    expect(backend.pushes).toHaveLength(pushes);
  });

  // Block reminders are keyed per device and uploaded outside this engine, but they are deleted
  // with the person's own rights: so the cleanup has to run while the session is still live, and
  // sign-out is the one place both ways out of an account pass through. The engine is told only
  // "call this"; what it drops is src/sync/useSync.ts's business.
  it("takes this device's own registrations with the session, before the session goes", async () => {
    const order: string[] = [];
    setup({ local: withBlock(), dropDevice: async () => void order.push("dropDevice") });
    await flush();
    backend.signOut = async () => {
      order.push("client.signOut");
      backend.emitAuth(null);
    };
    await engine.signOut();
    await flush();
    expect(order).toEqual(["dropDevice", "client.signOut"]);
    expect(engine.getState().session).toBeNull();
  });

  it("signs out all the same when this device's registrations cannot be dropped", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setup({ local: withBlock(), dropDevice: async () => void (await Promise.reject(new Error("offline"))) });
    await flush();
    await engine.signOut();
    await flush();
    expect(engine.getState()).toMatchObject({ session: null, status: "local" });
    expect(warn).toHaveBeenCalled();
  });

  it("switching to another account is treated as a first sign-in", async () => {
    backend.rows.set(U2.userId, { data: clone(withBlock(defaultData(), "u2", 5)), updatedAt: 100 });
    setup({ local: withBlock() });
    await flush();
    await engine.signOut();
    expect(await engine.signIn(U2.email!, "correct horse")).toEqual({
      ok: true,
    });
    await flush();
    expect(engine.getState().session).toEqual(U2);
    expect(engine.getState().conflict).not.toBeNull(); // not silently overwritten by timestamps
    expect(backend.rows.get(U2.userId)!.data).toMatchObject({ weeks: [[{ id: "u2" }], []] });
  });

  it("drops results of requests that finish after the session ended", async () => {
    backend.rows.set(U1.userId, { data: clone(defaultData()), updatedAt: 500 });
    setup({ meta: { updatedAt: 500, syncedAt: 500, userId: U1.userId } });
    await flush();
    backend.holdPush = true;
    edit((d) => withBlock(d, "a", 0));
    await vi.advanceTimersByTimeAsync(1500);
    expect(backend.inFlight).toBe(1);
    await engine.signOut();
    backend.release();
    await flush();
    expect(store.getSnapshot().meta).toMatchObject({ userId: null, syncedAt: null });
    expect(engine.getState().status).toBe("local");
  });

  it("stop() detaches from the store and auth", async () => {
    setup({ session: null });
    await flush();
    engine.stop();
    backend.emitAuth(U1);
    await flush();
    expect(backend.pulls).toBe(0);
  });
});

describe("sync engine: Pro is sync (JP, 2026-11-17)", () => {
  it("an email without Pro: signed in, locked, nothing pulled or pushed; local edits stay", async () => {
    backend.pro = false;
    backend.rows.set(U1.userId, { data: clone(withBlock(defaultData(), "srv")), updatedAt: 9_000_000 });
    setup({ local: withBlock(), meta: { updatedAt: 500, syncedAt: null, userId: null } });
    await flush();
    expect(engine.getState()).toMatchObject({ session: U1, pro: false, status: "locked" });
    edit((d) => withBlock(d, "b2", 2));
    await vi.advanceTimersByTimeAsync(5000);
    expect(backend.pulls).toBe(0);
    expect(backend.pushes).toHaveLength(0);
    expect(store.getSnapshot().data.weeks[0].map((b) => b.id)).toEqual(["b1", "b2"]);
  });

  it("buying later: asking again (or coming back to the app) turns sync on", async () => {
    backend.pro = false;
    setup({ local: withBlock(), meta: { updatedAt: 500, syncedAt: null, userId: null } });
    await flush();
    backend.pro = true;
    engine.onVisible();
    await flush();
    expect(engine.getState()).toMatchObject({ pro: true, status: "synced" });
    expect(backend.pulls).toBe(1);
    expect(backend.pushes).toHaveLength(1);
  });

  it("asks about Pro once per sign-in; later pulls don't ask again", async () => {
    setup();
    await flush();
    engine.onVisible();
    await flush();
    expect(backend.proChecks).toBe(1);
    expect(backend.pulls).toBe(2);
  });

  it("offline at launch: not known yet, offline; asks when back online", async () => {
    online = false;
    backend.online = false;
    setup();
    await flush();
    expect(engine.getState()).toMatchObject({ pro: null, status: "offline" });
    online = backend.online = true;
    engine.onOnline();
    await flush();
    expect(engine.getState()).toMatchObject({ pro: true, status: "synced" });
  });

  it("a session that can't be restored offline isn't treated as signed out (no sign-in page)", async () => {
    backend.getSession = async () => {
      throw new SyncError("network", "Failed to fetch");
    };
    setup();
    await flush();
    expect(engine.getState()).toMatchObject({ ready: true, session: null, restoreFailed: true });
    backend.emitAuth(U1); // back online: auth-js refreshes the token
    await flush();
    expect(engine.getState()).toMatchObject({ restoreFailed: false, session: U1 });
  });

  it("a failed restore that turns out signed out clears restoreFailed", async () => {
    backend.getSession = async () => {
      throw new SyncError("network", "Failed to fetch");
    };
    setup();
    await flush();
    backend.emitAuth(null);
    await flush();
    expect(engine.getState()).toMatchObject({ restoreFailed: false, session: null });
  });

  it("signing out forgets Pro; the next account is asked afresh", async () => {
    setup();
    await flush();
    await engine.signOut();
    expect(engine.getState()).toMatchObject({ session: null, pro: null, status: "local" });
    backend.pro = false;
    backend.emitAuth(U2);
    await flush();
    expect(engine.getState()).toMatchObject({ session: U2, pro: false, status: "locked" });
  });

  it("Google or Apple: hands the provider the app's address to come back to", async () => {
    setup({ session: null });
    await flush();
    expect(await engine.signInWith("google")).toEqual({ ok: true });
    expect(backend.oauth).toEqual([{ provider: "google", redirectTo: REDIRECT }]);
    backend.online = false;
    expect(await engine.signInWith("apple")).toEqual({ ok: false, reason: "offline" });
  });
});
