# Turning on block reminders

This guide makes block reminders actually arrive. Rebalance already knows which blocks have a reminder and when each one is due — this is the part that sends them: a pair of keys, one secret, one small function, and a job that runs every minute.

It takes about 20 minutes and you only do it once. You don't need to write any code, but you do copy a few values between windows, so keep a notepad open.

Before you start, sync must already be set up: [docs/SUPABASE_SETUP.md](SUPABASE_SETUP.md). Reminders use the same Supabase project. They do **not** need Pro — reminders are free, sync is the paid feature — but they do need an account, because the reminder has to be stored somewhere the server can see it.

Supabase changes its dashboard now and then. If a button has a slightly different name than written here, look for the closest match in the same area.

---

## What the pieces are

- **A VAPID key pair.** Two values that identify Rebalance to Apple's, Google's and Mozilla's push services. The **public** half goes into the app's build; the **private** half is a secret and stays on the server. Nothing signed by anyone else can send to your people's phones.
- **The `send-reminders` function.** Already written, in `supabase/functions/send-reminders/`. You deploy it; you never edit it.
- **A job that runs every minute.** Postgres itself calls the function once a minute and the function sends whatever is due.

> **Nothing secret belongs in the repository.** The private key and the service_role key are typed into Supabase, never into a file in this project. Both windows below are the only places they are ever pasted.

---

## Part 1 — Make the key pair

1. Open a terminal in the project folder and run:

   ```sh
   npx web-push generate-vapid-keys
   ```

   Say yes if it offers to install `web-push` for this one run. It prints two lines:

   ```
   Public Key:
   BLn...  (87 characters)

   Private Key:
   t2Q...  (43 characters)
   ```

2. Copy both into your notepad for the next three parts, and label them clearly. The public one is harmless. The private one is a password: don't paste it into chat, a commit, or a file in this project.
   - **Lost the private key later?** Generate a new pair and redo Parts 2 and 5 together. A mismatched pair means every push is refused and nothing arrives.

## Part 2 — Give the secrets to the function

3. In Supabase, open **Edge Functions** in the left sidebar, then **Secrets** (on some dashboard versions: **Project Settings → Edge Functions → Secrets**, or a **Manage secrets** button on the Edge Functions page).
4. Add three secrets, one at a time (**Add new secret**):
   - **Name** `VAPID_PUBLIC_KEY`, **Value**: the public key from step 1.
   - **Name** `VAPID_PRIVATE_KEY`, **Value**: the private key from step 1.
   - **Name** `VAPID_SUBJECT`, **Value**: `mailto:` followed by your support address, e.g. `mailto:aide@rebalanceweek.com`. Push services want a way to reach you if something goes wrong; a plain `https://rebalanceweek.com` works too.
5. Save. You should see the three names listed, with their values hidden.
   - You do **not** add the project URL or the service_role key here. Supabase gives every function those automatically.

## Part 3 — Deploy the function

> **If you have changed `supabase/functions/send-reminders/index.ts`, typecheck it before you deploy.** Nothing in `npm run build` or `npm test` reads that file: `tsconfig.app.json` covers `src` only, and the test suite reaches it as plain text. (Its judgement lives beside it in `push.ts`, which a test does import and so does get typechecked — which is what makes the gap easy to miss.) With [Deno](https://deno.land) installed:
>
> ```sh
> deno check supabase/functions/send-reminders/index.ts
> ```
>
> A pass prints `Check file:///…/index.ts` and nothing else. Treat anything it does report as real: no check has ever been run over this file, here or in CI, so a first run is as likely to find something that was always there as something you just wrote. A typo in a table or column name in the PostgREST chain, or a row shape that no longer matches the table, reaches a live run before anything else says so.

6. In the terminal, in the project folder:

   ```sh
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase functions deploy send-reminders
   ```

   `YOUR_PROJECT_REF` is the code in your project URL: in `https://abcdefghijklm.supabase.co` it is `abcdefghijklm`. `supabase link` asks for the database password from Part 1 of the sync guide; if you didn't keep it, reset it under **Project Settings → Database**.

7. When it finishes, **Edge Functions** in the dashboard lists `send-reminders`. Open it — the **Logs** tab is where you'll look if reminders don't arrive.
   - A deploy takes under a minute. Re-deploying later is safe and replaces the function in place.

## Part 4 — Run the database file again

> **Was an earlier draft of the reminders tables ever pasted into this project?** If you are not sure, assume it was. (A brand new project: it wasn't — skip this box.) Run these two lines in the **SQL Editor** before step 8, reminders first:
>
> ```sql
> drop table if exists public.reminders;
> drop table if exists public.push_subscriptions;
> ```
>
> `create table if not exists` does **not** upgrade a table that is already there, and an earlier draft's `reminders` keyed its foreign key on `endpoint` alone. That single-layer key is the precise hole the current `(user_id, endpoint)` one exists to close — the one that would otherwise let a client write reminders onto another person's device. Dropping the two tables deletes only pending reminders and device registrations, which each device re-creates the next time it turns a reminder on. ([REMINDERS_CHECK.md](REMINDERS_CHECK.md) Stage 1 is how you confirm afterwards which key this project ended up with.)

8. Open **SQL Editor**, paste all of `supabase/schema.sql`, and **Run**. Reminders need two things this adds: the tables themselves, and the index the sender searches with. You should see **Success. No rows returned**.
   - Once the tables are the current ones, running the file again changes nothing else, and it is safe at any time. Not before: the file adds whatever is missing, but never rebuilds a table that is already there — which is what the box above is for.

> **Never edit `set_reminders` (or any other function in that file) in the dashboard.** Change `supabase/schema.sql` and paste the whole file again. The app has a test pinning the exact wording of one of that function's error messages, because that message is how a device notices its reminders were pointed at an endpoint it no longer owns, and re-registers itself. A dashboard edit is the one change that leaves every test green while that repair quietly stops happening.

## Part 5 — Send the reminders every minute

9. Still in **SQL Editor**, open `supabase/schema.sql` in your editor and scroll to the very bottom, to the commented block under "Sending the reminders". Copy it into a new query and **remove the leading `--` from each line** (most editors do this with Ctrl+/ over the selection).
10. Fill in the two placeholders:
    - `YOUR_PROJECT_REF` — the same code as in step 6.
    - `YOUR_SERVICE_ROLE_KEY` — **Project Settings → API Keys**, the **service_role** key: the long value beginning `eyJ`, on newer dashboards under **Legacy API keys**. It must be that one, not a `sb_secret_…` key: the function checks the caller against exactly the key Supabase hands it, which is the `service_role` one. This is the one powerful key in the project. It belongs here, inside your own database, and nowhere else — never in the repository, never in the browser, never in either repo's variables.
11. **Run** it. You should see one row back with a job id.
    - If it says `schema "cron" does not exist`, the extensions aren't on. Turn them on in the dashboard instead: **Database → Extensions**, search for `pg_cron`, and enable it; then the same for `pg_net`. (The two `create extension` lines at the top of the block do the same thing when your role is allowed to.) Then run the schedule again.
    - To check it later: `select * from cron.job;` lists the schedule, and `select * from cron.job_run_details order by start_time desc limit 10;` shows the last runs.
    - **A "succeeded" run only means the request was handed over.** `net.http_post` queues it and returns straight away, so the job succeeds even when the function then refuses the call. What the function actually answered is here:

      ```sql
      select id, status_code, content, created from net._http_response order by created desc limit 10;
      ```

      A healthy minute is `200` with a body like `{"sent":1,"dropped":0,"gone":0,"failed":0}` — that `content` is the only record of what each run did. A `403` there means the key in step 10 isn't the `service_role` one.
    - To change or remove it: `select cron.unschedule('send-reminders');` first, then run the block again.

## Part 6 — Give the public key to the app's build

The sender is now ready, but the phone can't subscribe until the **app** knows the public key. A subscription belongs to one web address, and the app Sophia has on her Home Screen is `https://rebalanceweek.com/app/`, which is built by the **site repo** — not by this one ([docs/DOMAIN_MOVE.md](DOMAIN_MOVE.md)).

> **This is the step that is easy to miss and silent when missed.** Set the key only in this repo and everything still builds, every test still passes, the switch still appears — and no notification is ever delivered to anybody, because the live app never asked any push service for a subscription.

12. Open the **site repo** on GitHub (the one that publishes `rebalanceweek.com`), then **Settings** → **Secrets and variables** → **Actions** → the **Variables** tab.
13. **New repository variable**: **Name** `VITE_VAPID_PUBLIC_KEY`, **Value**: the public key from step 1. A Variable, not a Secret — the build has to read it, and the value is public by design.
14. Re-run that repo's deploy workflow (**Actions** → the deploy workflow → **Run workflow**) and wait for the green check.
15. Do the same in **this** repo — <https://github.com/Malinovent/cadence> → **Settings** → **Secrets and variables** → **Actions** → **Variables** → **New repository variable**, `VITE_VAPID_PUBLIC_KEY` — and re-run **Deploy to GitHub Pages**. This is the old `malinovent.github.io/cadence/` address, which only shows the move card now, but keeping the two builds alike means a test deploy behaves like the real one.

## Part 7 — For local development (optional)

16. Add the public key to `.env.local` next to the Supabase values:

    ```
    VITE_VAPID_PUBLIC_KEY=BLn...
    ```

17. Restart `npm run dev`. `.env.local` is never committed. The private key never goes in it — nothing in the app has any use for it.

---

## How to check it worked

Reminders only arrive on a phone or computer where Rebalance is **installed** (on iPhone: added to the Home Screen — Safari tabs cannot receive push at all) and **signed in**.

1. **The switch offers itself.** Open a block, turn **Remind me** on, and allow notifications when asked. If the row says "Reminders need an account", sign in first; if it says to add Rebalance to the Home Screen, do that and open it from there.
2. **The device registered.** In Supabase → **Table Editor** → `push_subscriptions`, there is now one row, with a long `endpoint`.
3. **The reminder was uploaded.** Set a reminder for a block starting a few minutes from now. In `reminders` there is a row with its `at`, `title` and `body`, and `sent_at` empty.
4. **It was sent.** Within a minute of that `at`, `sent_at` fills in and the notification appears — even with the phone locked and Rebalance closed. Tapping it opens Rebalance.
5. **It doesn't repeat.** Open and close the app a few times: `sent_at` stays as it was, and no second notification arrives. A reminder fires once per moment; moving the block or changing the lead time arms it again.

## Something's off?

- **No notification, and `sent_at` never fills in.** The job isn't reaching the function, or the function is refusing it. Check both, in this order: `select * from cron.job_run_details order by start_time desc limit 10;` shows whether the job ran at all, and `select id, status_code, content, created from net._http_response order by created desc limit 10;` shows what came back. A green run with a `403` beside it is a wrong `service_role` key in Part 5; a green run with nothing beside it at all is usually a mistyped project ref, so the request went nowhere.
- **`sent_at` fills in but nothing arrives.** The function sent it and the push service took it. On iPhone, check Rebalance's notifications are allowed in **Settings → Notifications**, and that you opened it from the Home Screen icon, not Safari.
- **The function's log says `forbidden`, or the job's response is a 401.** The key in Part 5 isn't the `service_role` one. If the dashboard shows no `service_role` key at all, turn **Legacy API keys** back on under **Project Settings → API Keys** — Rebalance's sender uses it, and only inside the database.
- **The function's log says `VAPID_PUBLIC_KEY is not set`** (or one of the others). Part 2's secrets didn't save, or a name is misspelled. Names are case sensitive.
- **The log shows pushes refused with 401.** The public key in the app's build and the private key in the secrets are from different pairs. Redo Parts 2 and 6 with one pair.
- **The switch never asks for permission, and the log shows nothing at all.** `VITE_VAPID_PUBLIC_KEY` is missing from the build that serves the app (Part 6), so no device ever subscribed. Nothing in the database will look wrong.
- **A reminder arrived very late.** It shouldn't: anything more than ten minutes past its moment is marked sent and dropped on purpose, because a reminder hours late is worse than none. If one still arrives late, the push service held it — the function asks them not to hold it longer than ten minutes.
- **Someone signed in on a second device.** Each device gets its own reminders, so both will ring. Signing out on a device deletes its registration and its pending reminders there and then, so nothing more is sent to it. A device whose notifications were switched off in the phone's own settings is a different case: the app notices (its switch reads off and it stops uploading) but leaves the registration where it is, so that one is cleaned up by the sender the next time it tries — the push service answers "gone", and the subscription and its reminders are deleted.

## What this stores, and for how long

A reminder row holds the block's name and the line to show, the moment it is due, and the device's push address — until it is sent, and then until the device replaces it on its next upload. Nothing else about the week ever leaves the device, and the week itself only syncs with Pro. The site's privacy page should say this in its own words.
