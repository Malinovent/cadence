# Block Reminders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A switch on a placed block that sends a notification to the person's phone when the block is about to start, at the start or a chosen number of minutes before.

**Architecture:** The device works out each reminder's absolute moment and uploads only the time and the line to show, keyed to that device's own push subscription; a per-minute Supabase cron sends what is due to that subscription. The week itself never leaves the device, so reminders work on a free account, which cannot sync. Pure logic in `src/lib/remind.ts`, a Pro-independent upload lane in `src/sync/reminders.ts`, and the app's first hand-written service worker.

**Tech Stack:** Vite 6 + `vite-plugin-pwa` 1.3 (moving from `generateSW` to `injectManifest`), React 18.3, TypeScript 5 strict, Vitest 3, Supabase (Postgres + RLS + Edge Function + pg_cron/pg_net), Web Push with VAPID.

**Spec:** `docs/superpowers/specs/2026-12-16-block-reminders-design.md`

## Global Constraints

- `legacy/cadence.html` is never edited. Styles come from `S.*` in `src/styles.ts`; no new tokens.
- Business logic goes in `src/lib/` as pure, unit-tested functions; components render and wire events.
- Never call a state setter or any side effect inside a React state updater.
- Everything loaded or imported passes through `normalizeData`; the `cadence:*` keys keep their shapes.
- Every visible string goes in **both** `src/i18n/en.ts` and `src/i18n/fr.ts` — `src/i18n/i18n.test.ts` pins the two catalogues to the same shape — and wording produced inside `src/lib/` goes through `LibWords` (`src/lib/words.ts` + `words.fr.ts`).
- `remind` is `number | undefined`: minutes before the start, **0 = at the start**, absent = no reminder, valid range **0–1440**.
- Reminders require an account but **not** Pro. Nothing in this feature may call `canSync()` or depend on `pro === true`.
- Reminders are keyed per **device** (`endpoint`), never per person.
- A reminder fires **once per (block, moment)**; a changed moment re-arms it.
- Nothing is sent more than **10 minutes** late.
- Reminders ship at `rebalanceweek.com/app/`; the old address shows the move card and needs nothing.
- When you add or move files, update `filemap.md`.
- Commands: `npm test`, `npm run lint`, `npm run build`.

## Review Focus

Five things the design implies that no task's own happy-path tests would catch. Each has a test added to the task that owns the code.

1. **A reminder set on a block that has already started** must never fire, and the row must not be uploaded — she will do this the first day she has the feature. (Task 3)
2. **A lead time longer than the block's start** — 60 minutes before an 00:30 block lands on the previous day, and must not silently clamp to midnight. (Task 3)
3. **Permission revoked in iOS Settings after subscribing** leaves a live row the push service will reject; the subscription and its reminders must be removed on 404/410, and the switch must stop reading as on. The app's half is tested in Task 5; the server's half has no harness in this repo — Edge Functions are not run by `npm test` — so it is a named hand check in Task 9 rather than a test that does not exist.
4. **`remind` surviving export and import** — `parseImport` feeds `normalizeData`, and a round trip must keep a valid reminder and drop a malformed one rather than throwing. (Task 2)
5. **Two blocks starting the same minute** produce two notifications at once; each must be its own notification rather than one replacing the other. (Task 7)

---

### Task 1: The app's own service worker

Riskiest change, so it goes first and ships behaviour-identical. Receiving a push needs worker code, and the build currently generates the worker with no room for any.

**Files:**
- Create: `src/sw.ts`
- Modify: `vite.config.ts` (the `VitePWA({...})` block, currently lines 31–67)
- Create: `src/sw.config.test.ts`
- Modify: `filemap.md`

**Interfaces:**
- Consumes: nothing.
- Produces: a service worker that precaches `self.__WB_MANIFEST` and will host the `push` and `notificationclick` listeners added in Task 7. `vite.config.ts` exports `workboxOptions` (the object passed as `injectManifest`) so a test can read it.

- [ ] **Step 1: Write the failing test**

```ts
// src/sw.config.test.ts
import { describe, expect, it } from "vitest";
import { workboxOptions } from "../vite.config";

describe("the service worker's precache", () => {
  it("precaches the same files as before the custom worker", () => {
    expect(workboxOptions.globPatterns).toEqual(["**/*.{js,css,html,woff2,png,svg,ico}"]);
    expect(workboxOptions.globIgnores).toEqual([
      "**/node_modules/**/*",
      "**/*-latin-ext-*.woff2",
      "**/*-vietnamese-*.woff2",
    ]);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run src/sw.config.test.ts`
Expected: FAIL — `workboxOptions` is not exported from `vite.config.ts`.

- [ ] **Step 3: Lift the workbox options out of the `VitePWA` call in `vite.config.ts`**

Export `const workboxOptions` holding exactly today's `globPatterns`, `globIgnores` and `cleanupOutdatedCaches`, and pass it as the plugin's `injectManifest` option. `navigateFallback` is **not** an `injectManifest` option — it becomes a `NavigationRoute` in `src/sw.ts` (Step 5). Keep `registerType: "autoUpdate"`, `injectRegister: "auto"`, `includeManifestIcons: false`, `devOptions` and the whole `manifest` object untouched, and add `strategies: "injectManifest"`, `srcDir: "src"`, `filename: "sw.ts"`.

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run src/sw.config.test.ts`
Expected: PASS.

- [ ] **Step 5: Write `src/sw.ts`**

A module-type worker that does what `generateSW` did and nothing more: `precacheAndRoute(self.__WB_MANIFEST)`, `cleanupOutdatedCaches()`, and a `NavigationRoute` on `createHandlerBoundToURL("index.html")` — the path is relative to the worker, i.e. `<base>index.html`, as today's comment in `vite.config.ts` says. Declare `self` as `ServiceWorkerGlobalScope` and add `/// <reference lib="webworker" />`. No push listener yet; Task 7 adds it.

- [ ] **Step 6: Typecheck and build**

Run: `npm run build`
Expected: PASS, and `dist/sw.js` exists.

- [ ] **Step 7: Confirm the precache really is the same**

Run: `node -e "const s=require('fs').readFileSync('dist/sw.js','utf8');const m=s.match(/\"revision\"/g);console.log('precached entries:',m?m.length:0)"`
Expected: a non-zero count in the same ballpark as a build from `main` (check out `main` into a scratch dir and compare if the number looks wrong). The real check is Task 9's offline test on a phone.

- [ ] **Step 8: Commit**

```bash
git add vite.config.ts src/sw.ts src/sw.config.test.ts filemap.md
git commit -m "The app builds its own service worker, doing exactly what the generated one did, so a push handler has somewhere to live"
```

---

### Task 2: `remind` on a block

**Files:**
- Modify: `src/lib/model.ts` (the `Block` type, and the block branch of `normalizeData`)
- Modify: `src/lib/model.test.ts`, `src/lib/actions.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `Block.remind?: number` — minutes before the start, 0 = at the start, absent = no reminder. `TemplateBlock` picks it up through `Omit<Block, "id" | "done">`, so templates keep reminders with no further change.

- [ ] **Step 1: Write the failing tests**

```ts
it("keeps a block's reminder", () => {
  const { data } = normalizeData({ weeks: [[block({ id: "a", remind: 25 })], []] });
  expect(data.weeks[0][0].remind).toBe(25);
});

it("keeps a reminder at the start of the block", () => {
  const { data } = normalizeData({ weeks: [[block({ id: "a", remind: 0 })], []] });
  expect(data.weeks[0][0].remind).toBe(0);
});

it.each([-5, 1441, Number.NaN, "25"])("drops a reminder of %p and counts it", (bad) => {
  const { data, dropped } = normalizeData({ weeks: [[block({ id: "a", remind: bad })], []] });
  expect(data.weeks[0][0].remind).toBeUndefined();
  expect(dropped).toBe(1);
});

it.each([null, undefined])("reads %p as simply no reminder, not as damage", (absent) => {
  const { data, dropped } = normalizeData({ weeks: [[block({ id: "a", remind: absent })], []] });
  expect(data.weeks[0][0].remind).toBeUndefined();
  expect(dropped).toBe(0);
});

it("keeps a reminder through an export and import round trip", () => {
  // Review Focus 4: parseImport feeds normalizeData
  const { data } = normalizeData(JSON.parse(JSON.stringify(
    normalizeData({ weeks: [[block({ id: "a", remind: 25 })], []] }).data,
  )));
  expect(data.weeks[0][0].remind).toBe(25);
});

it("carries a reminder into a template and back out again", () => {
  // JP, 2026-12-16: templates hold notifications. This is the only way a reminder
  // survives a roll forward, so it is pinned here rather than left to Omit<>.
  // saveTemplate on a week holding a remind: 25 block, then applyTemplate to the
  // other week -> the placed block has remind: 25.
});
```

`null` and a missing field both mean "no reminder" and cost nothing in `dropped`; only a present,
wrong-typed or out-of-range value counts as damage. The template test belongs in
`src/lib/actions.test.ts` next to the existing template cases, not in `model.test.ts`.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run src/lib/model.test.ts`
Expected: FAIL — `remind` is not on `Block`.

- [ ] **Step 3: Add the field and its validation**

`remind?: number` on `Block`, documented in the same voice as the `icon` and `buffer` comments above it (optional and additive; an older copy of the app drops it and nothing else changes). In `normalizeData`'s block branch, keep it only when `Number.isFinite(v) && v >= 0 && v <= 1440`, otherwise drop it the way the other malformed pieces are dropped.

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run src/lib/model.test.ts src/lib/actions.test.ts && npm test`
Expected: PASS, whole suite green.

- [ ] **Step 5: Commit**

```bash
git add src/lib/model.ts src/lib/model.test.ts src/lib/actions.test.ts
git commit -m "A block can carry a reminder: minutes before its start, 0 at the start, kept through normalize and templates"
```

---

### Task 3: `src/lib/remind.ts`

**Files:**
- Create: `src/lib/remind.ts`
- Create: `src/lib/remind.test.ts`
- Modify: `src/lib/words.ts`, `src/lib/words.fr.ts` (a `remind` section on `LibWords`)
- Modify: `filemap.md`

**Interfaces:**
- Consumes: `Block`, `Category` (`src/lib/model.ts`); `mondayOf`, `addDays` (`src/lib/balancedWeeks.ts`); `LibWords` (`src/lib/words.ts`); `WeekIndex` (`src/lib/actions.ts`).
- Produces:

```ts
export type Reminder = { blockId: string; at: Date; title: string; body: string };
export const REMIND_PRESETS: readonly number[];                       // [0, 5, 10, 15, 30, 60]
export const remindAt: (b: Pick<Block, "day" | "start" | "remind">, week: WeekIndex, now: Date) => Date | null;
export const remindLabel: (mins: number, w?: LibWords) => string;      // "At the start" / "25 minutes before"
export const remindText: (b: Block, cats: readonly Category[], w?: LibWords) => { title: string; body: string };
export const dueReminders: (data: CadenceData, now: Date) => Reminder[];
```

- [ ] **Step 1: Write the failing tests**

```ts
// src/lib/remind.test.ts
describe("remindAt", () => {
  it("is null for a block with no reminder", () => { /* remind undefined -> null */ });

  it("is the block's start when the reminder is at the start", () => {
    // Mon 2026-12-14 is a Monday. Block { day: 1, start: 18 * 60, remind: 0 }, week 0
    // -> Tue 2026-12-15 18:00 local
  });

  it("is the chosen number of minutes before the start", () => {
    // same block, remind: 25 -> Tue 2026-12-15 17:35 local
  });

  it("is next week's date on week 2", () => {
    // week 1 -> Tue 2026-12-22 17:35 local
  });

  it("stays on the wall clock across a daylight-saving change", () => {
    // America/Montreal springs forward Sun 2027-03-14. A Wednesday 09:00 block in the week of
    // 2027-03-15 is 09:00 local, not 08:00 or 10:00: assert getHours() === 9.
  });

  it("crosses midnight backwards when the lead time is longer than the start", () => {
    // Review Focus 2: { day: 1, start: 30, remind: 60 } -> Mon 23:30, the day before
  });
});

describe("dueReminders", () => {
  it("includes a block with a reminder still to come", () => {});
  it("leaves out a block with no reminder", () => {});
  it("leaves out a ticked block", () => {});
  it("leaves out a moment that has already passed", () => {});   // Review Focus 1
  it("includes blocks from both weeks", () => {});
});

describe("the wording", () => {
  it("says at the start and N minutes before", () => {
    expect(remindLabel(0)).toBe("At the start");
    expect(remindLabel(25)).toBe("25 minutes before");
  });

  it("names the block the way the grid does", () => {
    // an area called Rest, no label -> { title: "Rest", body: "Rest starts in 25 minutes" }
    // remind 0 -> body "Rest starts now"
    // a label "Long run" on an Exercise block -> title "Long run"
    // a buffer block -> named with w.panel.buffer
  });
});
```

Set the test clock with `vi.setSystemTime` and `process.env.TZ = "America/Montreal"` (the project's own locale), as the other date tests in `src/lib/` do — follow `balancedWeeks.test.ts`'s approach rather than inventing one.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run src/lib/remind.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Implement the module**

`remindAt`: take `addDays(mondayOf(now), week * 7 + b.day)` for the block's local midnight, then
`new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, b.start - b.remind)`. Both helpers already
build dates from local y/m/d, and the constructor normalizes a negative or over-1440 minute count into
the neighbouring day, which is what makes the DST and midnight-crossing cases above come out right —
do not do arithmetic on epoch milliseconds.

`remindText`: name the subject exactly as `blockAriaLabel` in `src/lib/blockAria.ts` does — the block's
`label` when it has one, otherwise its areas' names joined with `w.blockAria.and`, or `w.panel.buffer`
for a buffer. Body from the new `w.remind` wording.

`dueReminders`: both weeks, `remind !== undefined`, `!done`, `remindAt(...) > now`.

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run src/lib/remind.test.ts && npm test && npm run lint`
Expected: PASS, whole suite green, no lint errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/remind.ts src/lib/remind.test.ts src/lib/words.ts src/lib/words.fr.ts filemap.md
git commit -m "When a block's reminder is due and what it says, as pure functions: right across a daylight-saving change and when the lead time crosses midnight"
```

---

### Task 4: The tables and the upload RPC

**Files:**
- Modify: `supabase/schema.sql`
- Modify: `src/sync/schema.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `public.push_subscriptions (user_id uuid, endpoint text primary key, p256dh text, auth text, created_at timestamptz)`; `public.reminders (user_id uuid, endpoint text references push_subscriptions(endpoint) on delete cascade, block_id text, at timestamptz, title text, body text, sent_at timestamptz, primary key (endpoint, block_id))`; and
  `public.set_reminders(p_endpoint text, p_reminders jsonb) returns void`.

- [ ] **Step 1: Write the failing tests**

Add to `src/sync/schema.test.ts`, in its existing text-matching style:

```ts
describe("schema.sql: reminders", () => {
  it("lets a signed-in person keep their own subscriptions and reminders", () => {
    for (const t of ["push_subscriptions", "reminders"]) {
      expect(grants(t, "select", "authenticated")).toBe(true);
      expect(grants(t, "insert", "authenticated")).toBe(true);
      expect(grants(t, "update", "authenticated")).toBe(true);
      expect(grants(t, "delete", "authenticated")).toBe(true);
      expect(new RegExp(`revoke\\s+all[^;]*\\bon\\s+table\\s+public\\.${t}\\b[^;]*\\banon\\b`, "is").test(sql)).toBe(true);
    }
  });

  it("does not gate reminders behind Pro", () => {
    // reminders are free (JP, 2026-12-16): no has_pro() in either table's policies
    const block = sql.slice(sql.indexOf("push_subscriptions"));
    expect(/policy[^;]*\breminders\b[^;]*has_pro/is.test(block)).toBe(false);
  });

  it("clears the sent mark only when the block's moment moved", () => {
    // the once-per-occurrence rule lives in this one clause
    expect(/on\s+conflict[^;]*\bsent_at\s*=\s*case\s+when[^;]*\bat\b[^;]*is\s+distinct\s+from/is.test(sql)).toBe(true);
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run src/sync/schema.test.ts`
Expected: FAIL — neither table is in the SQL.

- [ ] **Step 3: Write the SQL**

Both tables with RLS on and four policies each (`select`/`insert`/`update`/`delete`) on
`user_id = (select auth.uid())` and **no** `has_pro()`, plus the grants and the `revoke all ... from anon`,
following `cadence_state`'s block exactly. Then `set_reminders(p_endpoint text, p_reminders jsonb)`,
`language plpgsql`, `volatile`, `security invoker`, `set search_path = ''`, mirroring `push_state`:
raise `42501` when `auth.uid()` is null; refuse an endpoint that is not the caller's; upsert each
element of `p_reminders` on `(endpoint, block_id)` setting `at`, `title`, `body`, and
`sent_at = case when reminders.at is distinct from excluded.at then null else reminders.sent_at end`;
then delete that endpoint's rows whose `block_id` is not in the given set. Finish with
`revoke execute ... from public, anon` and `grant execute ... to authenticated`.

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run src/sync/schema.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/schema.sql src/sync/schema.test.ts
git commit -m "Where reminders live: one row per device per block, free of the Pro gate, re-armed only when the block's moment moves"
```

---

### Task 5: Permission and the push subscription

**Files:**
- Create: `src/sync/pushDevice.ts`
- Create: `src/sync/pushDevice.test.ts`
- Modify: `src/vite-env.d.ts` (`VITE_VAPID_PUBLIC_KEY`), `.env.example`, `filemap.md`

**Interfaces:**
- Consumes: `supabase` (`src/sync/client.ts`).
- Produces:

```ts
export type PushState =
  | { kind: "ready"; endpoint: string }
  | { kind: "askable" }          // supported, not yet asked
  | { kind: "denied" }           // the person said no, or turned it off in system settings
  | { kind: "needs-install" }    // iPhone in a Safari tab: no Notification at all
  | { kind: "unsupported" };     // no service worker or no push
export const pushState: () => Promise<PushState>;
export const askAndSubscribe: () => Promise<PushState>;   // call from a tap, never on load
export const dropDevice: (endpoint: string) => Promise<void>;
```

- [ ] **Step 1: Write the failing tests**

```ts
describe("pushState", () => {
  it("is unsupported without a service worker", () => {});
  it("is needs-install on an iPhone tab, where Notification is missing", () => {});
  it("is askable when permission is default", () => {});
  it("is denied when permission is denied", () => {});
  it("is ready with the endpoint when a subscription already exists", () => {});
  it("is denied, not ready, when permission was revoked after subscribing", () => {});  // Review Focus 3
});

describe("askAndSubscribe", () => {
  it("subscribes with the VAPID key and stores the row", () => {});
  it("stays denied and stores nothing when the person says no", () => {});
});
```

Stub `navigator.serviceWorker`, `window.Notification` and `PushManager` per test; use `jsdom` for this
file the way `src/interaction/engine.test.ts` does, and a fake Supabase client like `engine.test.ts`'s.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run src/sync/pushDevice.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Implement the module**

`pushState` reads `Notification.permission` **and** the existing `pushManager.getSubscription()`, and
returns `denied` when permission is no longer `granted` even if a subscription object survives — that
is Review Focus 3, and it is why permission is not assumed from the subscription's existence.
`askAndSubscribe` calls `Notification.requestPermission()`, then `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })` with `import.meta.env.VITE_VAPID_PUBLIC_KEY` converted from base64url to a `Uint8Array`, then upserts the row into `push_subscriptions`. `dropDevice` deletes the row (its reminders cascade).

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run src/sync/pushDevice.test.ts && npm test && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sync/pushDevice.ts src/sync/pushDevice.test.ts src/vite-env.d.ts .env.example filemap.md
git commit -m "This device's side of notifications: whether it can receive them, asking once from a tap, and knowing when permission was taken away"
```

---

### Task 6: The upload lane

**Files:**
- Create: `src/sync/reminders.ts`
- Create: `src/sync/reminders.test.ts`
- Create: `src/sync/useReminders.ts`
- Modify: `src/App.tsx` (start the lane beside `useSync`), `filemap.md`
- Modify: `src/lib/syncUi.ts` + its test if the `locked` sentence no longer tells the truth

**Interfaces:**
- Consumes: `dueReminders`, `Reminder` (Task 3); `pushState`, `PushState` (Task 5); `set_reminders` (Task 4); the store from `src/state/store.ts`.
- Produces: `createReminderLane({ store, client, now }) => { start(): void; stop(): void; refresh(): void }`, and `useReminders()` for `App.tsx`.

- [ ] **Step 1: Write the failing tests**

```ts
describe("the reminder lane", () => {
  it("uploads this device's set when it starts", () => {});
  it("uploads again, debounced, when the data changes", () => {});
  it("uploads when the page becomes visible", () => {});
  it("uploads when the day rolls over while the app is open", () => {});   // week 0 is always this week
  it("uploads nothing when signed out", () => {});
  it("uploads nothing when this device cannot receive notifications", () => {});
  it("uploads without Pro", () => {});       // the whole point: never calls canSync
  it("sends only its own endpoint's set", () => {});
});
```

Fake backend and fake timers, exactly as `src/sync/engine.test.ts` sets them up.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run src/sync/reminders.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Implement the lane**

Framework-free, like `engine.ts` but much smaller and with **no Pro check**: subscribe to the store,
debounce, and call `set_reminders(endpoint, dueReminders(data, now()))`. Triggers: start, store change,
`visibilitychange`, and a day rollover (compare `dayKey(now())` each minute — `src/state/useNow.ts`
already ticks on the minute and on visibility; reuse it from the hook rather than adding a timer here).
`useReminders.ts` is the thin React wrapper that owns one lane per mount, in the shape of
`src/sync/useSync.ts`.

- [ ] **Step 4: Run them and watch them pass**

Run: `npx vitest run src/sync/reminders.test.ts && npm test && npm run lint`
Expected: PASS, and `src/sync/engine.test.ts` untouched and green.

- [ ] **Step 5: Commit**

```bash
git add src/sync/reminders.ts src/sync/useReminders.ts src/sync/reminders.test.ts src/App.tsx src/lib/syncUi.ts filemap.md
git commit -m "Each device keeps its own reminders up to date on the server, without Pro and without touching the sync engine"
```

---

### Task 7: Sending, and receiving on the phone

**Files:**
- Create: `supabase/functions/send-reminders/index.ts`
- Modify: `supabase/schema.sql` (the `cron.schedule` line, commented as a step JP runs)
- Modify: `src/sw.ts` (the `push` and `notificationclick` listeners)
- Create: `docs/REMINDERS_SETUP.md`
- Modify: `filemap.md`, `README.md`

**Interfaces:**
- Consumes: `reminders`, `push_subscriptions` (Task 4); `src/sw.ts` (Task 1).
- Produces: nothing other tasks consume.

- [ ] **Step 1: Write the failing test for the worker's side**

```ts
// src/sw.push.test.ts  (jsdom)
describe("the service worker's push handler", () => {
  it("shows the notification the server sent", () => {
    // payload { title, body, blockId } -> showNotification(title, { body, tag: blockId, ... })
  });

  it("gives two blocks at the same minute two notifications", () => {
    // Review Focus 5: different blockIds -> different tags, so neither replaces the other
  });

  it("focuses an open Rebalance on click instead of opening a second one", () => {});
});
```

Test the handler as a plain exported function (`onPush(event)`, `onNotificationClick(event)`) that
`src/sw.ts` registers, so it is testable without a worker environment.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run src/sw.push.test.ts`
Expected: FAIL — no handler exists.

- [ ] **Step 3: Add the listeners to `src/sw.ts`**

`push`: parse the JSON payload and `showNotification(title, { body, tag: blockId, icon, badge })` —
`tag` is the block id so simultaneous blocks do not collapse into one. `notificationclick`: close the
notification, then `clients.matchAll({ type: "window", includeUncontrolled: true })` and focus the
first Rebalance window, or `clients.openWindow(<base>)` when there is none.

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run src/sw.push.test.ts && npm run build`
Expected: PASS and a clean build.

- [ ] **Step 5: Write the Edge Function**

`send-reminders`: select reminders where `sent_at is null and at <= now() and at > now() - interval '10 minutes'`, joined to their subscription; send each as a VAPID-signed, encrypted web push **to the subscription its row names**; mark it sent; and on 404 or 410 delete the subscription, whose reminders cascade (Review Focus 3). Use the service-role key, server-side only. VAPID keys come from the function's secrets.

- [ ] **Step 6: Write `docs/REMINDERS_SETUP.md`**

A click-through page in the voice of `docs/SUPABASE_SETUP.md`, covering the parts JP does by hand: generate the VAPID pair; set the private key and subject as function secrets; deploy the function; enable `pg_cron` and `pg_net` and add the `* * * * *` schedule; set `VITE_VAPID_PUBLIC_KEY` **in the site repo's build** as well as this repo's variables — say plainly that the production app at `rebalanceweek.com/app/` is built by the site repo, so missing it means everything passes and no notification ever arrives.

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/send-reminders/index.ts supabase/schema.sql src/sw.ts src/sw.push.test.ts docs/REMINDERS_SETUP.md filemap.md README.md
git commit -m "Reminders go out every minute and arrive as a notification, one per block, dropping anything more than ten minutes late"
```

---

### Task 8: The switch Sophia sees

**Files:**
- Create: `src/components/BlockRemind.tsx`
- Modify: `src/components/BlockEditor.tsx` (beside `<BlockTasks/>`, line 111), `src/components/BlockSheet.tsx`, `src/components/Block.tsx` (the bell), `src/components/SettingsView.tsx` (a Reminders row)
- Modify: `src/i18n/en.ts`, `src/i18n/fr.ts`
- Modify: `filemap.md`

**Interfaces:**
- Consumes: `REMIND_PRESETS`, `remindLabel` (Task 3); `pushState`, `askAndSubscribe`, `dropDevice`, `PushState` (Task 5); `actions.updateBlock(id, { remind })` (already in `src/state/useCadence.ts`).
- Produces: `<BlockRemind block cats actions big? />`, following `BlockTasks`'s props exactly — `big` for the phone sheet's 44 px rows.

- [ ] **Step 1: Write the failing test**

```ts
// src/i18n/i18n.test.ts already pins en/fr to the same shape; extend the editor's keys
it("has the reminder wording in both languages", () => {
  for (const cat of [en, fr]) {
    expect(typeof cat.editor.remind).toBe("string");
    expect(typeof cat.editor.remindNeedsAccount).toBe("string");
    expect(typeof cat.editor.remindNeedsInstall).toBe("string");
    expect(typeof cat.editor.remindDenied).toBe("string");
  }
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run src/i18n/i18n.test.ts`
Expected: FAIL — the keys are missing.

- [ ] **Step 3: Add the strings to `en.ts` and `fr.ts`**

Under `editor`: `remind` ("Remind me"), `remindWhen` ("When"), `remindCustom` ("Custom…"),
`remindMinutes` ("minutes before"), `remindNeedsAccount` ("Reminders need an account"),
`remindNeedsInstall` ("Add Rebalance to your Home Screen to get reminders"),
`remindDenied` ("Notifications are off for Rebalance in your phone's settings"),
`remindOn` (for the bell's accessible name). Settings keeps its own short row under its existing group.
French goes in even though French is off, because `i18n.test.ts` pins the shapes.

- [ ] **Step 4: Run it and watch it pass**

Run: `npx vitest run src/i18n/i18n.test.ts`
Expected: PASS.

- [ ] **Step 5: Build `BlockRemind.tsx` and wire it in**

A switch, off when `block.remind === undefined`. Turning it on is the tap that calls `askAndSubscribe`
(permission can only be asked from a gesture), and sets `remind` to a sensible default of 15 only once
the state comes back `ready`. On then shows a `<select>` of `REMIND_PRESETS` labelled by `remindLabel`
plus "Custom…", which reveals a minutes field clamped to 0–1440. When `pushState()` is not `ready` or
`askable`, the row renders disabled with the matching sentence from Step 3 and, when signed out, a link
to the sign-in page. Add it beside `<BlockTasks/>` in both the editor and the sheet, using `S.*` styles
already in `styles.ts`. In `Block.tsx` show a small bell when `remind !== undefined`, placed so it
survives the narrow phone week column (see `narrowTick` in `src/lib/dayview.ts` for the room already
measured there). In `SettingsView.tsx` add one `SetRow` saying whether this device will receive
reminders, with a control that calls `dropDevice` to stop them here.

- [ ] **Step 6: Check it in the browser**

Run the dev server and confirm: the row appears in the desktop editor and the phone sheet, the switch
asks for permission once, choosing 25 minutes stores `remind: 25`, the bell appears on the block, and
the row reads disabled with the right sentence when signed out.

- [ ] **Step 7: Commit**

```bash
git add src/components/BlockRemind.tsx src/components/BlockEditor.tsx src/components/BlockSheet.tsx src/components/Block.tsx src/components/SettingsView.tsx src/i18n/en.ts src/i18n/fr.ts filemap.md
git commit -m "Remind me, on a block: a switch, at the start or a number of minutes before, and a plain sentence when this device can't receive them"
```

---

### Task 9: The whole thing, on a real phone

The one check no test in this repo can make.

**Files:**
- Modify: `docs/SPEC.md` (push notifications leave the non-goals), `docs/PLAN.md` (the entry for this work)

- [ ] **Step 1: Everything green**

Run: `npm test && npm run lint && npm run build`
Expected: PASS.

- [ ] **Step 2: Fly offline**

Install the built app, open it, go offline, and confirm it still opens and shows the week. This is the
check Task 1 could not make, and the anti-goal it guards: a reminder feature that costs offline use is
a failure even if the reminders work.

- [ ] **Step 3: Receive one**

On a phone with the app on the Home Screen and signed in to a **free** account: set a reminder 2 minutes
before a block, lock the phone, and confirm the notification arrives, says the block's name, and opens
Rebalance when tapped. Then confirm opening the app repeatedly does not re-send it.

- [ ] **Step 4: Take permission away and confirm the row goes**

Review Focus 3's server half, which no test in this repo can reach. Turn Rebalance's notifications off
in the phone's own settings, leave a reminder due, and let the cron run: the push service answers 410,
and the function must delete that subscription and its reminders. Check both tables are clear of that
endpoint afterwards, and that the app's switch now reads off rather than on.

- [ ] **Step 5: Update the docs**

`docs/SPEC.md`: push notifications move out of the non-goals, with a line pointing at the design.
`docs/PLAN.md`: an entry in the established voice, including what is left — JP's hand steps from
`docs/REMINDERS_SETUP.md`, and the privacy-page line in the **site repo** saying reminders store a
block's name and time until they are sent.

- [ ] **Step 6: Commit**

```bash
git add docs/SPEC.md docs/PLAN.md
git commit -m "Reminders are no longer a non-goal: the spec and plan say what shipped and what is left for JP"
```
