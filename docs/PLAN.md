# Plan

**Name and domain (2026-11-09):** the product is **Rebalance** (same name in French), site at **https://rebalanceweek.com** (registered at Namecheap). The app keeps its address https://malinovent.github.io/cadence/, its `/cadence/` base path and its `cadence:*` storage keys, so saved weeks survive; "Cadence" in the tasks below is the working name.

Status legend: [ ] todo · [~] in progress · [x] accepted. Each phase stops for the user's OK.

## Phase 1 — Port

### [x] 1. Scaffold — Light
Create the Vite + React 18 + TypeScript (strict) project in the repo root, following SPEC "Stack" and the `src/` layout in SPEC "Architecture" (empty placeholder modules are fine). Add Vitest and ESLint 9 flat config (typescript-eslint, eslint-plugin-react-hooks). npm scripts: `dev`, `build` (`tsc -b && vite build`), `preview`, `test` (`vitest run`), `test:watch`, `lint`. `index.html`: title "Cadence — Weekly Time Balancer", `html, body { margin:0; padding:0; background:#f4ede1 }`, `#root { min-height:100vh }`, the legacy emoji favicon for now. `main.tsx` renders a placeholder in `<React.StrictMode>`. Set `base: "/cadence/"` in `vite.config.ts`. Update `filemap.md`.
Verify: `npm run build`, `npm test` (one trivial test), `npm run lint` all pass.
Depends: none.

### [x] 2. Core logic + tests — Careful
Port the pure logic from `legacy/cadence.html` into `src/lib/` per SPEC "Architecture" and "Data model": constants, `fmtTime`/`fmtDur`, `freeGaps`/`resolvePlacement` (verbatim semantics), a new pure `resizeBlock` extracted from the legacy resize handler, types, `migrateBlocks`/`migrateTemplates`/`normalizeData`, `storage.ts` (five keys, defaults), `transfer.ts` (export envelope + import parse/validate per SPEC "Export / import"), and `actions.ts` with every state transition the UI needs (placeBlock, moveBlock, resize, addTag, removeTag, updateBlock, removeBlock, toggleDone, saveTemplate, applyTemplate, deleteTemplate, advanceWeek, resetStats, updateCat, addCat, removeCat, replaceAll). Actions take `CadenceData` (plus args, plus `activeWeek` where the legacy code uses it) and return new `CadenceData`, never mutating input. `uid` and `Date.now` are injectable for tests. Unit tests per SPEC "Definition of done".
Verify: `npm test` green, `npm run lint`, `npm run build`.
Depends: 1.

### [x] 3. UI port — Careful
`src/styles.ts` (verbatim port of `S`, tokens, `FONT_IMPORT`), `useCadence` hook (load via storage, persist each key on change, expose actions from task 2), and the components in SPEC "Architecture" reproducing legacy rendering exactly (block states: dashed/solid/filled, multi-tag gradient ring with mask-composite, pips, desc/time visibility thresholds, editor). Interactions stay on the HTML5 drag API and mouse events for now (Phase 3 replaces them), but the resize must call `resizeBlock`. Adds the `settings` nav button routed to an empty `SettingsView` (task 4 fills it).
Verify: build, lint, tests; side-by-side with `legacy/cadence.html` in a browser.
Depends: 2.

### [x] 4. Settings: export / import — Medium
Implement `SettingsView` exactly per SPEC "Settings view", using `transfer.ts` and the `replaceAll` action.
Verify: export, edit something, import the file, data restored; import a flat legacy-keys file; import garbage shows the error.
Depends: 3.

## Phase 2 — PWA + deploy

### [x] 5. PWA setup — Careful
vite-plugin-pwa (generateSW, autoUpdate, app-shell precache, navigateFallback), manifest per SPEC Phase 2, self-hosted fonts via @fontsource (replacing the Google Fonts @import), iOS meta tags, viewport-fit=cover, safe-area padding on the root, icon pipeline from `assets/icon.svg` (placeholder until task 7).
Verify: build, lint, tests; `vite preview` shows SW registered, manifest valid, app loads offline.
Depends: Phase 1.

### [x] 6. GitHub Pages workflow — Light
`.github/workflows/deploy.yml`: on push to main, npm ci, test, build, deploy `dist` with the official Pages actions.
Verify: YAML lint-clean; build command matches package.json.
Depends: Phase 1.

### [x] 7. Final icons — dropped: user picked design A, which is the placeholder art (no text), so task 5's icons are final
Replace the placeholder `assets/icon.svg` with the design the user picked (text converted to paths), regenerate all icon sizes.
Verify: PNGs render correctly at 180, 192, 512 and favicon sizes.
Depends: 5, user's icon choice.

## Phase 3 — Mobile (design approved, see SPEC "Phase 3 design")

### [x] 8. Touch interaction engine — Heavy
Replace HTML5 drag and mouse resize with a Pointer Events engine per SPEC "Interaction engine", "Press / hover feedback", "Tap-to-place", "Resize", "Editor additions", "No zoom". Works in the current 7-column grid on all widths.
Verify: unit tests for pure gesture maths; build/lint/tests; browser at desktop width (mouse) and mobile emulation (touch): pickup, move, tray drop, tag drop, tap-to-place, resize, autoscroll, cancel.
Depends: Phase 2.

### [x] 9. Phone day view — Medium
Per SPEC "Phone layout": day strip, single column, 40px rows, swipe, default day; editor day chips follow the block.
Verify: mobile emulation screenshots; desktop unchanged.
Depends: 8.

## Phase 4 — Sync (see SPEC "Phase 4 design")

### [x] 10. Sync engine + schema + setup guide — Careful
`supabase/schema.sql`, `.env.example`, Supabase client (null when env missing), `cadence:meta` handling and edit-time bumping, pure sync decision functions with tests, a `useSync` hook exposing status/session/actions (sendCode, verifyCode, signOut, resolveConflict), workflow env vars, and `docs/SUPABASE_SETUP.md` click-through guide for the user.
Verify: unit tests with a fake client; build/lint; app still runs local-only without env.
Depends: Phase 3.

### [x] 11. Sync UI — Medium
Header status, Settings "Account & sync" (signed out / code entry / signed in), conflict card + calendar banner, per SPEC "UI".
Verify: browser with a faked sync state; real end-to-end once the user's project exists.
Depends: 10.

## Phase 5 — Handoff

### [x] 12. Migration file — Medium
`handoff/cadence-export.html`: a copy of `legacy/cadence.html` with only an "Export my data" button added; downloads the same envelope as `buildExport` from the five localStorage keys.
Verify: seeded legacy data exports, and the file imports into the new app with zero skipped entries.
Depends: Phase 4.

### [x] 13. README + install note — Light
`README.md` and `handoff/INSTALL-IPHONE.md` (one page for the user's friend).
Depends: Phase 4.

## Post-launch (see SPEC "Post-launch changes")

### [x] 14. Hide tray + solid block backgrounds — Light
Depends: none.

### [x] 15. Tasks tab — Careful
Data model + storage + normalize + export/import + sync document + actions + TasksView + nav.
Depends: none (runs alongside 14; does not touch Sidebar.tsx or Block.tsx).

## Sprint 0 — Pre-sale page, due 2026-11-15 (see `docs/BRIEF-sprints-0-1.md`)

Plan approved 2026-11-04. Site repo: `D:\Custom Apps\rebalance-site` (renamed from `cadence-site` 2026-11-09; GitHub repo `Malinovent/rebalance-site` to create).

### [~] S0.1 Site repo scaffold + i18n — Medium
`rebalance-site` repo: static Vite site (no React runtime needed), FR/EN pages with French default for Quebec, translation files, self-hosted fonts and clip placeholder, Pages workflow, custom domain once DNS exists.
Done: Vite + TS site, build-time FR/EN render, root language redirect, self-hosted fonts, Pages workflow, tests for language/headline/source/waitlist/translations. Left: GitHub repo + custom domain.
Depends: JP's OK. 2026-11-09: name Rebalance filled in, `public/CNAME` = rebalanceweek.com; waitlist removed from the page (the app is ready). Left: JP signs in `gh`, repo created and pushed, Pages + custom domain + HTTPS, DNS at Namecheap.

### [~] S0.2 Landing page — Medium
Hero (A/B headline in session storage), how it works, offer, waitlist form, FAQ, footer, per `docs/wireframes/landing-*.png`. Reduced motion, Lighthouse a11y 90+, no third-party requests except checkout.
Done: all sections from the wireframes in both languages, A/B headline, waitlist client checks. Left: wire waitlist (S0.3) and checkout (S0.4), real clip, Lighthouse run.
Depends: S0.1.

### [~] S0.3 Supabase tables + `hits` + `waitlist` functions — Careful
`purchases`, `entitlements`, `waitlist`, `hits` tables (RLS: no public reads), edge functions with input validation, `?src=` / referrer source logic as pure tested functions, tagged link list.
Done (site repo): `supabase/presale.sql`, `hit` + `waitlist` edge functions with tested rules/handlers, page wiring (beacon hit, signup with consent version), `npm run links`, `supabase/SETUP.md`. Checked end to end against a local mock of the functions. Left: JP runs SETUP.md (region check, SQL, deploy, variables); confirmation email waits on an email tool.
Depends: JP's OK. Flag: Supabase region (Canada).

### [~] S0.4 Checkout adapter + webhook — Careful
Thin provider adapter (Paddle or Lemon Squeezy), overlay checkout in visitor's language, webhook signature check, purchase + entitlement write, refund handling, thank-you page.
Depends: S0.2, S0.3. Blocked on: merchant approval + test keys (Nov 5).
Done 2026-11-17 (site repo, Paddle): `paddle-webhook` function (signature check, transaction.completed → purchase + early_bird, approved full refund or chargeback → refunded + early_bird off; tested), Buy button opens Paddle's overlay in the page's language once `VITE_PADDLE_CLIENT_TOKEN` and `VITE_PADDLE_PRICE_ID` are set, then lands the buyer in the web app. Left: JP works through `docs/PADDLE_SETUP.md` (sandbox first), deploys the function, sends the token and price ID; then the end-to-end check (S0.7).

### [~] S0.5 Scoreboard — Medium
Private view for JP: weekly visitors, signups, purchases by headline and source, plus rates. Aggregation as pure tested functions.
Done (site repo): `scoreboard` function behind `SCOREBOARD_TOKEN` (counts only), `/scoreboard/` page in FR/EN, visits counted once per browser session; checked in the browser against sample data. Left: compare with the launch plan's scoreboard (not seen yet); live once JP runs SETUP.md.
Depends: S0.3.

### [~] S0.6 Legal pages, French first — Medium
Terms, Privacy, Refunds, What lifetime means; drafts with `[SELLER]`, `[SYNC TERM]`, `[NOTICE]` placeholders for JP's review.
Done (site repo): all four pages in FR (official) and EN, shared header/footer, EN pages link to the French first, tests for matching keys/tokens. Left: JP works through `docs/LEGAL-REVIEW.md` (placeholders, proposed refund terms, Law 25 commitments) and approves the copy.
Depends: S0.1. Blocked for final copy on: JP's decisions (Nov 10) and review (Nov 14).

### [ ] S0.7 End-to-end check — Light
Test-mode then live purchase + refund in FR and EN, waitlist signup, hit counts, scoreboard totals.
Depends: all of the above; JP's live purchase (Nov 14).

## Sprint 1 — No-regret features, 2026-11-16 to 2026-12-20 (see brief)

Each ships to JP's friend as it lands, in this order. Every storage change: JSON export first, migration tested on real-shaped data.

### [~] S1.1 A tick on every block — Medium
Shipped to main 2026-11-04.
Round tick on every block (bigger on touch), done = area tint, Now ring + minutes left, current-time line; SPEC "Sprint 1 changes". No stored-data change. Checked in the browser at desktop and phone sizes with emulated taps. Left: JP's OK, then real iPhone check after deploy.
### [~] S1.2 Guardrail quotas (floor / ceiling / range; quotas migrate to floors) — Careful
Done on branch `s1-guardrails`: `limit` on categories with lossless migration and a pre-migration copy (Settings download), balance maths + wording (tested), sidebar balance, guardrail picker. Real backup checked. Shipped to main 2026-11-04. Buffer block done on branch `s1-buffer` (tray item, no area, fills when an area is dropped on it, kept by templates). Buffer shipped to main 2026-11-04.
### [~] S1.3 Balanced weeks instead of daily streaks — Medium
Done on branch `s1-balanced-weeks`: judged from ticked history by calendar week, all balanced weeks this season (JP's choices), grace squares, rules in Settings (device-local), card in sidebar and Stats. Shipped to main 2026-11-04.
### [x] S1.4 One panel for areas and tasks (desktop panel, phone tray with tabs)
Done on branch `s1-panel`: desktop left panel (area drag handles with balance bars, buffer, notes, tasks; hideable), week bar above the grid, templates and roll forward below it, phone tray docked at the bottom with Areas/Tasks tabs and a slim folded bar (device-local). Tasks view folded into the panel. Per-area task folds come with S1.5. Shipped to main 2026-11-04.
### [x] S1.5 Tasks (first under areas, then one plain list) (schema v2; migrates the current Tasks tab's area-less tasks)
Done on branch `s1-tasks`: schema 2 tasks with migration (old tasks → Unsorted, JP's choice) and a pre-migration copy, drop on block / on empty time, one tick for a single-task block, tasks come back when a block is ticked or ends, done this week, no estimates (JP's call), per-area folds, phone Tasks tab grouped by area. Real backup checked (it predates tasks: zero drops, stable). Shipped to main 2026-11-04.
Changed on branch `s1-task-list` (JP, 2026-11-04): tasks are one plain list apart from the areas; they go into blocks only and show the block's colour dots there. Shipped to main 2026-11-04.
### [x] S1.6 Click or tap empty time to add (JP: armed tap stays; window when nothing is armed)
Done on branch `s1-slot-menu`: window beside the slot (desktop), bottom sheet (phone), lengths + areas + buffer, no tasks (JP), closes with nothing changed. Also the current-time line now sits above the blocks (JP). Shipped to main 2026-11-04.
Note: tasks have no estimates (JP, 2026-11-04), so a task picked there makes a block of the chosen length or its area's usual block, not "from its estimate".
### [x] S1.7 Welcome back
Done on branch `s1-welcome`: card after 7+ days without an edit (judged from the edit time at opening, or a newer one from the account), one tap per template builds Week 1, says how many blocks it replaces, "Not now" changes nothing; answered once per absence, per device. Hidden while there are no templates (S1.8). Shipped to main 2026-11-04.
### [x] S1.8 Starter templates
Done on branch `s1-starters`: work-heavy, family and recovery weeks, under-filled, a buffer a day; applying adds missing Rest/People (JP's choice: keep the person's own areas and limits); offered under Templates and in Welcome back. Shipped to main 2026-11-04.
### [x] Audit fixes (2026-11-06)
Done on branch `fix-sync-motion`: automatic task returns no longer count as edits (a stale device could overwrite newer account data), reduced-motion support. Shipped to main 2026-11-06.
On branch `s1-add-polish` (on top of that fix): add window is a one-tap area grid with no length row; block popup can add and remove tasks. Shipped to main 2026-11-06.
### [x] Undo after a week is replaced (audit item 7)
Shipped to main 2026-11-06. Audit items 3–6 (name in one file, bilingual install details and email template, About) shipped 2026-11-07 with the onboarding below.
### [x] Block popup: mark assigned tasks
Shipped to main 2026-11-06.
### [x] Onboarding + About, plain words, block count (2026-11-07)
Done on branch `onboarding`: words A (At least / At most / Between); visual B (each area's week counted in blocks, with under / over warnings in ink); onboarding path 1 (purpose page, then a guided first block: drag, its count, tick) with the "Getting started" checklist taking over after the first block; replay from Settings → About; About without the medical line; carries audit items 3–5 (name in one file, bilingual install details, bilingual email template). Shipped to main 2026-11-07. Same day, on branch `checklist-replay`: the checklist counts what's done from when it starts, and a replay restarts it at 0 of 5 (JP saw 5 of 5 on a replay); shipped. Left for JP: test on a real iPhone; paste the email template in Supabase, set the name and the `VITE_SITE_URL` variable.
### [x] Quest feedback and the phone block sheet (2026-11-07)
On branch `quest-feedback`: a toast at the top when a step is done away from the checklist, the cross-off on the checklist when it's seen, the finale card at five of five; on a phone a block opens in a sheet with no keyboard, 44 px controls, Delete and Done at the top; deleting a block can be undone. Shipped to main 2026-11-07. Then, on branch `quest-phone-size`, the toast and the finale a size up on a phone (JP); shipped. Left: test on a real iPhone (keyboard and sheet).
### [x] Add a task, bigger and on top (2026-11-07)
On branch `task-add-top`: "＋ Add a task" first in the list as a full-width 44 px button, a 44 px field and "Add task" button, new tasks on top, the phone tray above the keyboard while typing (JP). Shipped to main 2026-11-07. Left: check the keyboard on a real iPhone.
### [x] Readable halves in the block counts (2026-11-07)
On branch `count-halves`: plain decimals, "0.5 more blocks", "1.5 more blocks" (FR « encore 0,5 bloc », « encore 1,5 bloc »), instead of the "½" sign, unreadable in the small mono type (JP: "Just use 1 or 1.5 or 0.5"). Shipped to main 2026-11-07.
### [x] Consumer basics (2026-11-07)
On branch `consumer-ready` (JP): crash screen with download and reload; help and feedback (VITE_SUPPORT_EMAIL, the site's FAQ); delete my account (`delete_my_account()` in schema.sql); sounds with a volume slider; a week review (and fanfare when balanced) after roll forward; looks (paper, night, high contrast, device); Settings → Your day (calendar hours, blocks anywhere in the day). Shipped to main 2026-11-08. Left: JP re-runs `supabase/schema.sql`, sets `VITE_SUPPORT_EMAIL`; test the deletion with a real account; open the app on every device before planning outside 7:00–23:00.

On branch `stats-clear` (JP, 2026-11-08): Stats shorter (last week as rows, bars with hours); rows and bars closer to their names; area icons (24, picked on the Areas page); Settings in four groups. Shipped to main 2026-11-08 (1a53c97). Then Settings as short rows, no paragraphs (JP: "more readable"), shipped 2026-11-08 (6dd0f91). Then the phone's week view, day templates and previews before a template is used. Left: update every device before picking icons or saving a day template.
### [x] Stats week by week (2026-11-08)
JP picked suggestions 1, 2, 3, 5 and 6 of docs/mockups/stats.html: tappable season squares with months, any week with ‹ › and "short" / "over" tags, the last 12 weeks per area, Reset stats moved to Settings, an empty state. Time invested unchanged. Committed to main; push when JP says.
### [x] Three states in the area squares (2026-11-08)
JP: "the blocks on the left need 3 states: not placed, placed, and complete". Option C of docs/mockups/square-states.html: empty, striped in the area colour (placed), solid (ticked). Committed to main; push when JP says.
### [x] Stats without Time invested; Done blocks soft or solid (2026-11-08)
JP: Time invested removed from Stats; Settings → Done blocks: Soft (the tint) or Solid (the area's colour, readable text); done squares past an at-most limit turn solid ink instead of staying striped. Committed to main; push when JP says.
### [x] Stats trends, decimal hours, consistency pass (2026-11-08)
JP: durations as decimal hours everywhere (1.5h); a consistency pass (headings, close vs delete, one confirm pattern, hide toggles, wording); squares past a goal striped while placed; Stats → Trends, option A (a line per area over 12 weeks / 6 months / a year, with an arrow against the 4 weeks before). Committed to main; push when JP says.
### [x] Phone week: a block's icons side by side (2026-11-08)
JP: "On mobile, in the weekly view, if there are multiple icons the align vertically". A block in several areas shows its icons in a row in the slim week column, as in the day view, two across on every phone, so three or four areas take two lines. The tick shows when there's room under the icons (`narrowTick`): from an hour, from an hour and a half for three or more areas. Committed to main; push when JP says.
### [~] S1.9 French and English
Done on branch `s1-finish`: catalogues for every string (en/fr), lib wording passed in, detection + Settings switch (device-local), Quebec formats, default areas named in the person's language. Shipped to main 2026-11-04. Left: JP reviews the French.
### [x] S1.10 Neutral stats
Done on branch `s1-finish`: "Last week" in Stats, one describing sentence per area, tested for judging words. Shipped to main 2026-11-04. copy
### [x] S1.11 Early-bird badge
Done on branch `s1-finish`: reads `entitlements.early_bird` for the signed-in email; badge by the logo, thank-you in Settings; remembered per device. Not checked against a live early-bird account yet (needs a real purchase row). Shipped to main 2026-11-04.

### [~] D1. The app at rebalanceweek.com/app/ — Careful
JP (2026-11-18): one proper website. The site at the root, the app at `/app/`, one deploy from the site repo (it builds the app from this repo with `VITE_BASE=/app/`); this repo's deploy asks it to rebuild (`SITE_DISPATCH_TOKEN`). The old address stays up with a "Rebalance has moved" card and a one-tap hand-off of the weeks (asks first on the new address; the file as fallback). Checked end to end in a headless browser across two local addresses: weeks arrive, Not now leaves both sides as they were, the old address keeps its copy; site pages stay outside the app's service worker.
Live 2026-11-18: both repos pushed, the site's `APP_*` variables set, Supabase URL settings and Google origin done (JP), `VITE_MOVED_TO` on: the old address shows the move card. Checked live in a throwaway headless browser: the card at malinovent.github.io/cadence/, 29 blocks handed to rebalanceweek.com/app/, "Done" on the old side, its copy kept.
Left: `SITE_DISPATCH_TOKEN` (JP, optional; until then the site's deploy is run by hand after app pushes); JP's friend moves their weeks. Later: the root becomes the app once Paddle approves; retire the old address once everyone has moved.

### [~] P1. Pro is sync; Google and Apple sign-in — Careful
JP (2026-11-17): Pro = sync between devices. The app asks for Pro after sign-in (`entitlements`: `pro` by hand or `early_bird` from the purchase) and syncs only with it; the database refuses too (`has_pro()` in the `cadence_state` policies). People who synced before keep Pro. Without Pro: "Sync is part of Pro", Get Pro (the site's offer), "I just bought it", and the hint to sign in with the email they paid with. Google and Apple buttons above the email code, shown once `VITE_AUTH_PROVIDERS` lists them. Tested (engine, links, provider switch).
Left: JP runs `supabase/schema.sql`, follows `docs/SIGNIN_SETUP.md` (Google, optionally Apple), sets the GitHub variables; check sign-in with Google on a phone.

### [~] R1. Rename to Rebalance + Paddle domain review — Medium
App: `APP_NAME` = "Rebalance" (header, page title, manifest name and short name, onboarding, legal text); address, base path and `cadence:*` keys unchanged. Site: seller Jean-Philippe Provost (sole proprietor), Paddle as merchant of record with its standard reseller wording, $39 USD early-bird lifetime, 30-day full refund with no conditions (paddle.net or email), privacy names Paddle as recipient of payment data, Contact page in FR/EN, "How you get it" card (pay, receipt, sign in to the web app with the same email).
Left: GitHub repo + Pages + rebalanceweek.com over HTTPS; repo variables (site `VITE_SITE_URL`; app `VITE_SITE_URL`, `VITE_SUPPORT_EMAIL`); check the Paddle list on the live site. Later: wire the Buy button to Paddle checkout after domain approval, and a Paddle webhook so a purchase gives access on sign-in.

### [ ] D1. Desktop app — Medium (JP, 2026-11-17)
JP wants Rebalance as a proper desktop app, not a browser tab. Today it already installs from Chrome or Edge (install icon in the address bar) with its own window, icon and offline use. To decide with JP: is that install enough once it's easy to find (an "Install on this computer" button in the app and on the site), or a store app (Microsoft Store and Mac App Store, by packaging the web app with PWABuilder), or a native shell (Tauri)? Constraints: same address and `cadence:*` keys, so a packaged app must load https://malinovent.github.io/cadence/ (data is stored per address) or sync through the account.

### [x] A1. Sign-in first, passwords, French off — Medium (JP, 2026-11-17)
The app opens on sign-in when signed out (Google, or email + password; create an account; forgot password), with "Continue without an account" remembered per device. Emailed codes removed. French switched off by `FRENCH_ON` until JP asks for it back. Design and plan in `docs/superpowers/`. Left: JP checks the Supabase email settings and templates (`docs/SIGNIN_SETUP.md` part 5), then deploy.

### [~] B1. Block reminders — Careful (JP, 2026-12-16)
JP: a block can remind you, free (an account, not Pro). Design `docs/superpowers/specs/2026-12-16-block-reminders-design.md`, build plan `docs/superpowers/plans/2026-12-16-block-reminders.md`. On branch `block-reminders`: the app's own service worker (offline use kept), when a reminder is due (daylight-saving safe) and its wording, a "Remind me" switch and lead time on a block and in the phone sheet, a Reminders row in Settings, an upload lane keyed by the device's push endpoint (never the person's, so two free devices don't replace each other's), `set_reminders` and the two tables in `schema.sql`, and the `send-reminders` Edge Function that pg_cron calls every minute (one notification per block per moment, nothing more than ten minutes late, a gone device cleaned up). The switch reads on only where this device can receive. Tested on this computer, with the encryption checked against the RFC's own example.
Left: nothing has run against a real Supabase, push service or phone yet. JP: follow `docs/REMINDERS_SETUP.md` (if an earlier draft of the tables was ever pasted, drop `reminders` then `push_subscriptions` first), then `docs/REMINDERS_CHECK.md` stage by stage on a computer and an iPhone, including a free account. Not in this repository: the privacy page on rebalanceweek.com (the **site repo**) must say that reminders store a block's name and time until they are sent; `VITE_VAPID_PUBLIC_KEY` in the site repo's variables. Open: the denied-notifications sentence follows viewport width, not install state; see what a phone shows (the check's last stage).
