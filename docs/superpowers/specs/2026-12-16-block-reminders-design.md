# Block reminders (design)

Date: 2026-12-16 · Asked by JP, from Sophia's request · Approach **A** chosen by JP · Reviewed once by a
builder, the corrections folded in · JP settled the three open questions (see "Answered by JP") ·
**Approved by JP, 2026-12-16.** Build plan: `docs/superpowers/plans/2026-12-16-block-reminders.md`

## Intent

Sophia asked for it: when she drags a block onto her week and opens it, she wants a switch that turns
on a reminder, and a choice of when it arrives — at the block's start, or a number of minutes before
("let's say 25"). The notification reaches her phone.

JP, on what it's for: "The notification is just a reminder. Of course it could be done in a calendar,
but she would want a reminder when to start her next block of time (and what that block of time is)."
So the notification carries two things and no more: **when to start**, and **what it is**. Nothing
clever, no coaching voice, no balance talk.

This reverses a non-goal. `docs/SPEC.md` lists push notifications as out of scope and keeps the code
Capacitor-friendly for the day they arrive. That day is now, on the web rather than in a wrapper.

## Goals

- A reminder switch on a placed block, off by default, in both the desktop editor and the phone sheet.
- A lead time: at the block's start, or N minutes before, with a few presets and a custom number.
- The notification arrives on the phone while Rebalance is closed and the phone is locked.
- It says what the block is: "Rest starts in 25 minutes", "Rest starts now".
- The reminder belongs to the block: move the block and it moves, delete the block and it goes.
- Reminders need an account, not Pro (see Approaches).
- Offline use and the precache keep working exactly as they do today.

## Non-goals

- Reminders on tasks, snooze, quiet hours, or a daily digest.
- A repeating-reminder *setting*. A reminder has no schedule of its own: it belongs to its block and
  fires once for each occurrence of it. A block left in the week does come round again — see
  "Once per occurrence" below — but that is the week repeating, not the reminder.
- A reminder for a whole area ("remind me for every Exercise block"); per block only, as asked.
- Reminders from a browser tab on a phone: on iPhone that is impossible, and the UI says so.
- Email or SMS reminders.
- Any change to Pro, to `cadence_state`, to the conflict choice, or to the `cadence:*` keys.
- Native iOS or Android (Capacitor), still deferred.

## Anti-goals

- Breaking the service worker. The switch from a generated worker to a custom one touches the
  precache that every person's offline app depends on. A reminder feature that costs offline use is a
  failure even if the reminders work.
- A notification for a block she has already ticked, moved, or deleted.
- A pile of stale notifications arriving at once after a server outage or a phone coming back online.
- Silence that looks like success: the switch must never read as on when this device can't actually
  receive anything (permission denied, signed out, not installed on iPhone).
- Reminders becoming a reason to buy Pro. They are a reason to come back to the app.

## Constraints

Three facts set the shape, all verified 2026-12-16:

1. **The web cannot schedule a local notification.** Chrome's Notification Triggers API was the
   attempt and [its development ended](https://developer.chrome.com/docs/web-platform/notification-triggers);
   no browser ships it. Anything that fires while the app is closed must be *sent* at that moment.
2. **iPhone web push needs a Home Screen install**, and permission must be asked after installing,
   [from a tap](https://documentation.onesignal.com/docs/en/web-push-for-ios). Sophia already has
   Rebalance installed, so for her this is one allow prompt.
3. **Supabase can send.** [pg_cron with pg_net calls an Edge Function on a schedule](https://supabase.com/docs/guides/cron/quickstart),
   down to every minute.

Also binding: `src/lib/` holds pure, unit-tested logic and components only render (CLAUDE.md); every
visible string goes in both `src/i18n/en.ts` and `fr.ts` even while French is off, because
`i18n.test.ts` pins the two catalogues to the same shape; everything loaded or imported passes through
`normalizeData`.

## Approaches

1. **Web push, with reminders in a table of their own (chosen).** The device works out the absolute
   moment for each block that has a reminder on, and uploads only what the notification needs: the
   time, and the line to show. A per-minute cron sends what is due. The week itself never has to leave
   the device, so reminders work for anyone with an account, free or Pro, and the date arithmetic
   happens where the timezone is actually known.
2. **Web push driven off the synced week.** The server reads the `cadence_state` row it already keeps
   and works out the times itself. No new upload path, but it would be Pro-only (the RLS policies
   require `has_pro()`), and the server would have to redo timezone and daylight-saving maths that the
   phone already does correctly.
3. **Capacitor wrap.** Real local notifications: exact, offline, no account, no server. Rejected for
   now as a project rather than a feature — an App Store account, a build pipeline and a second
   release channel. Still the better end state; nothing here blocks it, and `remind` on the block is
   exactly what a wrapper would read.
4. **A subscribed calendar feed (.ics).** Rejected: it splits her week across two apps, and the phone
   refetches a subscribed calendar on its own slow schedule, so a reminder set twenty minutes ago may
   never arrive.
5. **In-app only (the block rings while Rebalance is open).** Rejected: never reaches a phone in a
   pocket, which is the entire request.

**Free with an account, not Pro** — confirmed by JP. Pro is sync; reminders are what get someone to
open the app. Approach 1 is what makes this possible: because the device uploads only the reminder
lines and not the week, reminders don't have to ride on the Pro-gated `cadence_state` row.

## Design

### The data

`Block` gains one optional field:

```ts
remind?: number; // minutes before the start; 0 = at the start. Absent = no reminder.
```

Optional and additive, so an older copy of the app drops it and changes nothing else, exactly as
`icon` and the day-template `day` flag already do. A week saved as a template keeps its reminders, and
applying it sets them again — JP's decision, and the only way a reminder survives a roll forward.

**Correction (2026-12-17, found in build):** this document claimed the field rides into templates for
free because `TemplateBlock = Omit<Block, "id" | "done">`. That is true of the *type* and false of the
*code*. `saveTemplate` and `saveDayTemplate` in `src/lib/actions.ts` build each template block field by
field rather than spreading it, so `remind` was silently dropped on the way in. Both now carry it with a
conditional spread, in the same style as the `buffer` flag beside it. Applying a template already
spreads, so it needed nothing. The test that caught this was added to the plan during its own
self-review, on the grounds that a decision of JP's should not rest on a type inference.

`normalizeData` validates it: a finite number from 0 to 1440, else the field is dropped and counted in
`dropped` like every other malformed piece.

### `src/lib/remind.ts` (pure, unit-tested)

- `REMIND_PRESETS` — at the start, 5, 10, 15, 30, 60 minutes before.
- `remindAt(block, week, now): Date | null` — the absolute moment. Built from
  `addDays(mondayOf(now), week * 7 + block.day)` and then the local-midnight constructor with
  `block.start - remind` minutes, so it is right across a daylight-saving change (both helpers in
  `balancedWeeks.ts` already build dates from local y/m/d for this reason). `null` when the block has
  no reminder.
- `remindLabel(mins, w)` — "At the start", "25 minutes before", for the control.
- `remindText(block, cats, w): { title, body }` — the notification's two lines. The subject is named
  the way `blockAriaLabel` already names a block: its areas, or the buffer's name, plus its label when
  it has one. "Rest starts now" at the start, "Rest starts in 25 minutes" before.
- `dueReminders(data, now): Reminder[]` — what this device uploads. Every block in both weeks with
  `remind` set, **not done**, whose moment is still in the future. A ticked block never reminds.

### Once per occurrence (JP's rule)

A reminder fires **once for its block at a given moment**, and re-arms when that moment changes. Two
things follow, and together they are what JP asked for:

- Opening the app five times in one week does not send five notifications. The moment is unchanged, so
  the reminder stays sent.
- A block still sitting in the week next Tuesday *is* a new moment, so it rings again. Roll forward is
  manual, week 0 is always this week, and `done` is not cleared until a week rolls — so an un-rolled
  week keeps reminding, week to week, which is the week repeating rather than the reminder. Once she
  does roll forward, a hand-placed block is gone and its reminder with it; a block that came from a
  template brings its reminder back, because templates keep it.
- Moving the block, or changing its lead time, changes the moment and so re-arms it. She gets the
  reminder at the new time, which is the only sensible reading of having moved it.

The whole rule lives in one `on conflict` clause on the upload (see below): on `(endpoint, block_id)`,
update the time and the text, and clear `sent_at` **only when the stored moment and the new one
differ**. There is no other bookkeeping, nothing flows back from the server, and `Block` needs no
"already reminded" field.

### Getting them to the server

**Reminders belong to a device, not to a person.** This is the correction a review of this document
forced, and it shapes the whole server half. Sync is Pro: `canSync()` in `src/sync/engine.ts` requires
`pro === true`, and a free account pushes and pulls nothing (status `locked`). So two devices on one
free account hold *different* weeks. Had reminders been keyed per person with whole-set replacement,
the last device to open would have wiped the other's reminders, and a staleness stamp would have
locked the older device out of reminders for good — silence that looks like success, the anti-goal
above. Keyed per device, each installation owns its own rows, nothing arbitrates, and no stamp is
needed.

Two new tables, both RLS'd to the signed-in person's own rows, neither requiring `has_pro()`:

- `push_subscriptions` — `user_id`, `endpoint` (primary key), `p256dh`, `auth`, `created_at`. One row
  per device that allowed notifications.
- `reminders` — `endpoint` (references the subscription, cascade on delete), `block_id`,
  `at timestamptz`, `title`, `body`, `sent_at`; primary key `(endpoint, block_id)`. `user_id` carried
  alongside for RLS.

A device re-uploads **its own** set through one RPC. For each reminder it upserts on
`(endpoint, block_id)` with the "once per occurrence" clause above — new time and text, `sent_at`
cleared only if the moment moved — and it deletes that endpoint's rows for blocks no longer in the set,
so turning a reminder off, or deleting the block, takes the row with it. Nothing a device writes can
affect another device's rows, so the order devices open in stops mattering. For a Pro account, every
device computes the same set from the same synced week and so every allowed device rings — which is
what notifications normally do.

It uploads on launch, when the page becomes visible, and whenever the data changes (debounced), plus
when the day rolls over while the app is open. That last one matters: week 0 is always *this* week
(`src/lib/now.ts`), so the same block maps to a new date each week, and a set uploaded today runs out.
The horizon is the two weeks the app itself holds; if nobody opens Rebalance for a fortnight the
reminders lapse, which is honest — reminders follow use rather than outliving it.

**Correction (2026-12-17, found in a review of the finished branch):** that list was missing
`online`. This app is local-first and advertises offline use, so setting a reminder with no
connection is an ordinary act, not an error — and the lane's only answer to a failed upload is to
say so and wait for the next trigger. On a subway, with the tab left open and no further edit, the
reminder would have gone unsent until midnight. The lane now listens for `online` beside
`visibilitychange`, as `src/sync/useSync.ts` has always done for the sync engine.

This does **not** go through `src/sync/engine.ts`. That module is the most load-bearing and most
tested in the repo and every path in it assumes the Pro gate; reminders need a lane that runs without
Pro. A separate `src/sync/reminders.ts` owns the subscription, the debounce and the triggers, with the
pure set-building in `src/lib/remind.ts`. `engine.test.ts` should not need to change. One knock-on:
`src/lib/syncUi.ts` words the `locked` status as nothing syncing, which is no longer quite true for a
free account — it now uploads reminder lines. Check the sentence still tells the truth.

`src/sync/schema.test.ts` reads `schema.sql` as text and pins the privileges the browser needs; the
new tables get the same treatment, since a missing grant fails with 42501 before RLS runs and the app
can only report it as a sync error.

### Sending

A `send-reminders` Edge Function, called every minute by pg_cron through pg_net. It takes reminders
where `sent_at is null and at <= now()`, **and `at > now() - interval '10 minutes'`** so an outage
does not deliver a morning's worth of notifications at once; for each, sends a VAPID-signed, encrypted
web push to **the subscription that row belongs to**; marks them sent; and deletes any subscription the
push service reports as gone (404 or 410), which takes its reminders with it.

VAPID keys live in the function's secrets, the public one also in `VITE_VAPID_PUBLIC_KEY` for the
browser's subscribe call. **Which origin gets it matters and is easy to get wrong:** a push
subscription belongs to one origin and worker scope, and the production app Sophia has on her Home
Screen is `rebalanceweek.com/app/`, built by the *site repo* (`docs/DOMAIN_MOVE.md`), not by this one.
So the variable has to reach that repo's build, not just this repo's Pages deploy — otherwise
everything compiles, every test passes, and no notification is ever delivered. The old
`malinovent.github.io/cadence/` address needs nothing: `VITE_MOVED_TO` makes it show the move card.
`.env.example` gains the key, and `docs/` gains a setup page in the style of `SUPABASE_SETUP.md` for
the parts JP does by hand — the keys, the secret, the cron line, and the site repo's variable.

### Receiving

The build currently generates its service worker (`VitePWA` with the default `generateSW`). Receiving
a push needs worker code, so the build moves to `strategies: "injectManifest"` with a `src/sw.ts` that
precaches `self.__WB_MANIFEST` and adds two listeners: `push` shows the notification, and
`notificationclick` focuses an open Rebalance or opens one. Everything the current config does —
`navigateFallback: "index.html"`, `cleanupOutdatedCaches`, the glob patterns and ignores, no icons in
the manifest precache — must be carried across unchanged and checked, because this is the one change
that can cost people their offline app.

### What Sophia sees

A row in the block editor and in the phone sheet, built once and shared by both the way `BlockTasks`
already is:

```
  Remind me                                   ( o—)
  ─────────────────────────────────────────────────
  Remind me                                   (—o )
  When          [ 25 minutes before  ▾ ]
```

Choosing "Custom…" reveals a minutes field. Turning the switch on is the tap that asks for
notification permission, the first time.

When this device cannot receive a reminder, the row says so plainly instead of pretending, and the
switch stays off: signed out → "Reminders need an account" with a link to the sign-in page; permission
refused → how to turn it back on; iPhone in a Safari tab → "Add Rebalance to your Home Screen to get
reminders". A block with a reminder shows a small bell in the grid, so she can see which ones have one
without opening them.

Settings gains a short Reminders row in the existing `SetRow` style: whether this device will receive
them, and a way to stop them on this device.

Every string goes into `en.ts` and `fr.ts`.

### Tests

- `remind.test.ts` — the moment across a daylight-saving boundary, on week 2, at the start versus
  before, midnight wrap; ticked and past blocks dropped; the wording of the label and both lines.
- `model.test.ts` — a valid `remind` survives normalize, a bad one is dropped and counted.
- `schema.test.ts` — the new tables' grants.
- `reminders.test.ts` — the upload lane with a fake backend and fake timers, the way `engine.test.ts`
  does it: a device replaces only its own rows, uploads on each trigger, and does nothing when signed
  out or when permission was refused.
- The once-per-occurrence rule, which is the subtlest thing here and belongs in SQL-shaped tests
  against the RPC: uploading the same set twice leaves a sent reminder sent; the next week's upload
  re-arms it; moving the block or changing the lead time re-arms it; turning the reminder off or
  deleting the block removes the row; one device's upload never touches another's.
- The existing suites must stay green, in particular the sync engine's.

**The precache is checked two ways, not by a test alone.** `npm test` runs in the `node` environment
and nothing in the repo can assert over a built worker; putting a production build inside the test run
to inspect `dist/sw.js` is too much weight for every commit. Instead: a cheap unit test pins the
workbox options the config passes (globs, ignores, `navigateFallback`, `cleanupOutdatedCaches`) so a
regression shows up as a failing test, and the real check is done once by hand — build, install, fly
offline, confirm the app still opens and a reminder still arrives. That hand check is a step of the
plan with its own line, not an afterthought.

## What's left to the builder

- Whether the Edge Function signs VAPID with a Deno web-push library or by hand; either is fine if the
  dead-subscription cleanup works.
- Whether iOS also gets [Declarative Web Push](https://progressivewebapps.com/background/ios-web-push/)
  (a payload that needs no worker code) as a belt-and-braces path, or whether the single custom-worker
  path covers both. Prefer one path unless it misbehaves on the phone.
- The exact presets, if 5/10/15/30/60 feels wrong once it is on screen.
- Where the bell sits on a block so it survives the narrow phone week column.

## Calls I made, for JP to check while reading

1. Ticking a block done cancels its reminder; a reminder whose moment has passed is never sent.
2. Buffer blocks can have reminders too, named the way the buffer is named everywhere else.
3. The row is shown but disabled with a reason when this device can't receive, rather than hidden.
4. A bell on blocks that have a reminder.
5. Nothing arrives more than 10 minutes late; after that it is dropped rather than delivered.
6. Reminders are keyed per device, so a reminder reaches every device that allowed them.
7. Reminders ship at `rebalanceweek.com/app/` only; the old address keeps showing the move card.
8. The precache is pinned by a config test and checked by hand once, rather than by building inside
   `npm test`.

## Answered by JP

**1. Once per block, and the week may bring it round again.** JP: "The reminder only fires once for
the block. However, templates can hold notifications. If the week doesn't rollover, it'll continue to
notify week to week. If it is rolled over, the template could potentially have the notification saved,
otherwise it needs to be done manually again." So a reminder has no schedule of its own and never
double-fires for one occurrence, but a block left in an un-rolled week is a fresh occurrence and rings
again. Written up as "Once per occurrence" above and carried by a single `on conflict` clause.

**2. Templates keep their reminders.** Confirmed by the same answer: a saved week carries `remind` into
its `TemplateBlock`s, and using the template sets the reminders again. That is also the only way a
reminder survives a roll forward — a hand-placed block's reminder goes when the block does, and she
sets it again.

**3. Reminders are free.** JP: "Reminders are free." So they need an account and not Pro, which is what
the per-device keying above exists to make work.

### Taken as settled by implication, say if wrong

Free reminders cannot work without the block's name and time sitting on the server until they are sent,
so "reminders are free" answers that question too. What is left is not a decision but a task: the
privacy page on `rebalanceweek.com` should say that reminders store a block's name and time until they
are sent. That page is in the site repo, so it is a separate task there rather than a step of this
plan, and this plan should not be called done without it.
