# Proving block reminders work

[docs/REMINDERS_SETUP.md](REMINDERS_SETUP.md) turns reminders on. This guide proves they work, and when they don't, tells you which part broke.

Why it exists: every test in this repository runs on this computer. None of them has talked to a real Postgres, a real Supabase function or a real push service, and none has seen a phone. The sender, the database file and the push request have only ever been checked against themselves (and, for the encryption, against the RFC's published example). This is the one check that puts them against the real thing.

It takes two to three hours, most of it waiting (several waits of 8 to 10 minutes), plus installing the app on the phone and making two accounts. Do the stages **in order**: each one assumes the one before it passed. At each step, **You should see** is the pass; **If not** says what that failure points at. Stop at the first failure and fix it before going on. Later stages would fail for the same reason and tell you nothing new.

Keep a notepad open. You need the project's SQL Editor, the function's **Logs** tab (Supabase → Edge Functions → `send-reminders` → Logs), and a phone.

Two accounts are needed, so create both now: **A**, a free account you can use on the phone, and **B**, a second free account (only stage 4 needs it, but it must already exist, so sign in once with it so it shows in `auth.users`). "Free" means no Pro: in the app, Settings shows "Sync is part of Pro" and a "Get Pro" button when signed in as that account. Reminders working there is the point of the whole feature (stage 6).

---

## Stage 0 — Before anything

1. On the computer, in the project folder: `npm test && npm run lint && npm run build`. **You should see** all three pass. **If not**, stop: nothing below means anything.
2. Is there any chance an *earlier draft* of the reminders tables was pasted into this Supabase project? If you are not sure, assume yes. A table that already exists is not upgraded by the schema file, and the earlier draft's weaker foreign key is exactly what the new one exists to replace. In the SQL Editor, run this once, **reminders first**:

   ```sql
   drop table if exists public.reminders;
   drop table if exists public.push_subscriptions;
   ```

   It only deletes pending reminders and device registrations, which each device re-creates the next time it turns a reminder on. Skip it only if this project has never seen the reminders tables. (A brand new project: skip.)
3. This guide needs the app live at `https://rebalanceweek.com/app/` (Stages 3 and 5 open it, and the old address only shows the move card, so there is no fallback). If that move isn't done yet ([DOMAIN_MOVE.md](DOMAIN_MOVE.md)), stop here.
3a. Do [REMINDERS_SETUP.md](REMINDERS_SETUP.md) Parts 1 to 6 if you have not (keys, secrets, deploy, the schema file, the cron line, the key in the site repo's build). Part 4 is where `supabase/schema.sql` is pasted. Then come back here.

---

## Stage 1 — The database file ran against real Postgres

The schema file has never run anywhere but in tests that read it as text. Paste it again now if you changed anything in Stage 0 and have not since.

4. Run each in the SQL Editor.

   ```sql
   select conname, pg_get_constraintdef(oid)
   from pg_constraint
   where conrelid = 'public.reminders'::regclass and contype = 'f';
   ```

   **You should see** two rows: the plain `FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE`, and one whose definition reads `FOREIGN KEY (user_id, endpoint) REFERENCES push_subscriptions(user_id, endpoint) ON DELETE CASCADE`. **If not** (no row names both `user_id` and `endpoint`, or no row comes back at all): the old table survived. Redo Stage 0 step 2, then paste the schema file again.

   ```sql
   select tablename, policyname from pg_policies
   where tablename in ('push_subscriptions', 'reminders') order by 1, 2;
   ```

   **You should see** eight rows, four per table (select, insert, update, delete, each "own"). **If not**: the paste stopped part way. Read the error it showed, fix, paste again.

   ```sql
   select indexname from pg_indexes where tablename = 'reminders';
   select proname from pg_proc where proname = 'set_reminders';
   ```

   **You should see** `reminders_pkey` and `reminders_due_idx`, and one `set_reminders`. **If not**: same as above.

---

## Stage 2 — The function is deployed, and the one name it depends on

The function has never run. Two facts about Supabase it relies on were never confirmed: that `supabase functions deploy` bundles the neighbouring `push.ts`, and that Supabase still supplies the service key to a function under the exact name `SUPABASE_SERVICE_ROLE_KEY`. The caller check and the database client both use that one name.

5. Open the function's page in the dashboard (this is how the dashboard looked when written; it may differ). **You should see** `send-reminders` with both `index.ts` and `push.ts` among its files, and the deploy command having printed no error. **If not** (the deploy complains about a module not found, or `push.ts` is missing): the bundler didn't follow the relative import. That is a code change, not a setting: tell the developer which message you saw. If your dashboard shows no file list, don't worry: step 6's 403 proves the same thing (the function boots, `./push.ts` imported, the key read).
6. Call it without the right key. On the computer (PowerShell; `curl.exe`, not `curl`) with the project's **anon** key, which is public:

   ```sh
   curl.exe -i -X POST https://YOUR_PROJECT_REF.supabase.co/functions/v1/send-reminders -H "Authorization: Bearer YOUR_ANON_KEY"
   ```

   **You should see** `HTTP 403` and `{"error":"forbidden"}`. That one answer proves the function starts, imports `push.ts`, reads the service key and refuses anyone else. **If not:**
   - `500` with `SUPABASE_SERVICE_ROLE_KEY is not set`: Supabase no longer injects the key under that name. This breaks the guard and the client together; tell the developer.
   - `500` with a module or boot error in the **Logs** tab: the function didn't load. Copy the first line of the log.
   - `401` from the platform (not our JSON): the anon key is wrong or mistyped.
   - `200`: the guard is open. Stop and tell the developer.
7. Wait for the next minute, then in the SQL Editor:

   ```sql
   select id, status_code, content, created from net._http_response order by created desc limit 5;
   ```

   **You should see** rows every minute with `200` and `{"sent":0,"dropped":0,"gone":0,"failed":0}`. This is the real caller with the real key: it proves the cron reaches the function, the key in Part 5 is the right one, and the first database query (the `sent_at` and `at` filters) is accepted by the real PostgREST. **If not:**
   - `403`: the key in Part 5 isn't the `service_role` one.
   - `500` with a message about a column, operator or filter: the query itself was refused. Copy the message; tell the developer.
   - no rows at all: the project ref in the cron line is wrong, or the job isn't there (`select * from cron.job;`).
   - `500` `VAPID_PUBLIC_KEY is not set`: Part 2 didn't take. (With nothing due the function does not even read the keys, so this only shows up in the first real send.)

---

## Stage 3 — A rehearsal on the computer, where you can see everything

A computer can't show you what an iPhone does, but it can show what the function, the database and the push service do, and DevTools shows what the page did. Doing the whole loop here first means a phone failure is a phone failure. Use Chrome or Edge on the live app (`https://rebalanceweek.com/app/`), signed in as **A**, with the notification setting for sites allowed and Windows' Focus Assist off.

8. Open a block, turn **Remind me** on, and choose **Allow** when the browser asks. **You should see** the switch on, the lead-time choices, and a bell on the block. **If not**, by what it says:
   - the switch never asks, and a row below says "This browser can't receive reminders": the build has no public key. `VITE_VAPID_PUBLIC_KEY` is missing from the site repo's build (Setup Part 6). Nothing in the database will look wrong; this is the silent one.
   - "Reminders need an account": sign in first (the page offers it).
   - "This device can't reach your account, so these reminders may not arrive.": the device subscribed but the write to the database was refused. Open DevTools → Console, find `push subscription not stored` and read the `code` in the object after it. Tell the developer.
9. In Supabase → Table Editor → `push_subscriptions`: **You should see** one row with your user id, a long `endpoint` (on Chrome it begins `https://fcm.googleapis.com/`) and `p256dh` and `auth` filled. **If not**: step 8 did not really succeed; see its last bullet.
10. Set the lead time to **5 minutes** on a block that starts about 8 minutes from now (placed today; blocks in the past never remind). In `reminders`: **You should see** one row for that block, `at` equal to its start minus 5 minutes (shown in UTC: check it against your own clock and time zone), `title` and `body` that read like the block, and `sent_at` empty. **If not**, and `push_subscriptions` has the row: the upload did not happen. Reload the app, wait 10 seconds, look again; if still nothing, the call to `set_reminders` is failing: Console shows it as `reminders not uploaded`. A `42501` message there that mentions "not your device" means the app should repair it by itself (step 15 tests exactly that).
11. **The push, accepted.** Wait until `at` has passed and one more minute. In the SQL Editor run the `net._http_response` query again. **You should see** a row with `{"sent":1,"dropped":0,"gone":0,"failed":0}`, and in `reminders` `sent_at` is now filled. That proves the real database accepted the second query (the one that looks up the device with `in (...)`, endpoints and all), the real push service accepted the hand-written signature and body, and the marking update worked. **If not:**
    - `sent` is 0 and `failed` is 1, and the function's Logs say `push refused fcm.googleapis.com 401` (or 403): the signature was refused. With the real service the possibilities are a public key in the build that doesn't match the private one in the secrets (redo Setup Parts 2 and 6 with one pair), or a mistake in how the request is signed: tell the developer the exact status. **401 or 403 is always visible here; it's the loud failure.**
    - `failed` is 1 and Logs say `push refused ... 400` (or 413): the request was malformed. Tell the developer.
    - `failed` is 1 and Logs say `push failed to send`: the function could not reach the push service or threw while building the request. Copy the log line.
    - nothing is sent and `sent_at` stays empty with 200 responses: the row wasn't found. Check `at` against UTC now.
12. **The notification, shown.** A pushed request being accepted is not a notification appearing. The push service answers **201** to a body it cannot make sense of too, and then nothing happens, and nothing is logged anywhere. So: **You should see** a desktop notification with the block's name, and clicking it brings Rebalance to the front. **If sent was 1 but nothing appeared:**
    - Check the browser's and Windows' notification settings first (Focus Assist, the site's notification permission).
    - Then DevTools → Application → Service Workers → the **Push** box → type any text and press **Push**. If a notification appears, the page's handler works, so the fault is on the sending side: the encrypted body is something the browser cannot open. (The known-answer test proves the encryption matches the RFC's published example; this is the only check against a real browser.) Tell the developer: this exact symptom, with the push service's host.
    - If nothing appears even then, the service worker's push handler is the fault.
13. **Not twice.** Close the app, open it again, three times over three minutes. **You should see** `sent_at` unchanged and no second notification. **If not**: it fires again, so the marking isn't sticking or the app's upload is re-arming it: tell the developer which.
14. **A dropped late reminder.** In the SQL Editor, push a pending reminder into the past:

    **Close the app on every device first** (all tabs): a returning tab refreshes its upload, and the upload deletes a row whose time is already past, which would erase this test's row before the sender sees it. Then:

    ```sql
    update public.reminders set at = now() - interval '30 minutes', sent_at = null where block_id = 'YOUR_BLOCK_ID';
    ```

    (`select block_id, at from public.reminders;` shows it.) Wait a minute. **You should see** `{"sent":0,"dropped":1,...}`, `sent_at` filled, **no notification**, and in the function Logs `reminder dropped, more than ten minutes late`. This is the only place the difference between "delivered" and "dropped on purpose" is recorded: both read as sent in the table, so after any report of a missed reminder, check the Logs for this line before anything else. **If not:** a `sent:1` here means the late rule isn't being applied. If the row has simply vanished (and no `dropped:1` appeared), the app re-uploaded first and deleted it: close the app properly and repeat. (Not testable here: the cap of 200 reminders per run.)
15. **The device repairs itself.** The phone can end up holding a subscription whose row is gone. Make that happen: in Table Editor delete that one `push_subscriptions` row (its `reminders` go with it). Back in the app, edit the block, for instance change its lead time. Wait 15 seconds. **You should see** the `push_subscriptions` row **come back** (same or new endpoint) with the reminder uploaded again, and no complaint under the switch. This proves the error the database raises, `set_reminders: not your device` with code `42501`, is shaped the way the app expects. **If the row does not come back**, and the switch says "This device can't reach your account, so these reminders may not arrive.", the guess about the error's shape is wrong, so the self-heal never fires. Console will show the real error, logged as `reminders not uploaded`. Tell the developer its `code` and `message`.
16. **Another person's device.** Needed once, because only a foreign key stops a reminder being written onto another person's device. Pick any `push_subscriptions` row and any *other* user's id (`select id, email from auth.users;`), then:

    ```sql
    insert into public.reminders (user_id, endpoint, block_id, at, title, body)
    values ('SOMEONE_ELSES_USER_ID', 'THAT_ROWS_ENDPOINT', 'x', now(), 'x', 'x');
    ```

    **You should see** an error mentioning `foreign key` and `violates`. **If it succeeds**, delete the row (`delete from public.reminders where block_id = 'x';`) and tell the developer: the composite key isn't in force. Re-check Stage 1's first query.

---

## Stage 4 — Two people, one phone (the second account)

When a phone's subscription belongs to the previous account, signing in as someone else must not hand your reminders to them, and must not leave that phone unable to get its own. The app repairs this by replacing its subscription. The database's reaction to that clash was reasoned, never observed, so make it happen on the computer (where Console is visible):

17. Re-read the device's current endpoint from `push_subscriptions` first (step 15 may have replaced the row). With the app still subscribed as **A** (rehearsal from Stage 3), find the other account's id, **B**, with `select id, email from auth.users;`. Then in the SQL Editor give that device's row to B:

    ```sql
    delete from public.reminders where endpoint = 'THAT_ENDPOINT';
    update public.push_subscriptions set user_id = 'B_USER_ID' where endpoint = 'THAT_ENDPOINT';
    ```

18. In the app (still signed in as A), change a block's lead time. **You should see**, within a few seconds: a **new** `push_subscriptions` row with a **different endpoint** and A's user id (the old row stays, under B, until the push service says it is gone), your reminder uploaded to it, and no complaint under the switch. **If not:**
    - the switch says "This device can't reach your account, so these reminders may not arrive.", and no new row: the refusal wasn't recognised as "this endpoint is somebody else's". Console shows `push subscription not stored` (here, unlike the upload) with a `code` (the guess was `23505` or `42501`): tell the developer which.
    - the endpoint did not change, and the row is now A's again: that would mean A took B's row. Stop and tell the developer at once: it is the one result here that is a privacy failure, not a nuisance.
19. Clean up: `delete from public.push_subscriptions where user_id = 'B_USER_ID';`.

---

## Stage 5 — Installed, offline, on the phone

Reminders must never cost offline use. A reminder feature that breaks offline is a failure even if every reminder arrives.

20. On the phone, open `https://rebalanceweek.com/app/` in Safari, and **Share → Add to Home Screen**. Open Rebalance **from the Home Screen icon**, sign in as **A**, wait for the week to show.
21. Switch the phone to **airplane mode**. Close Rebalance fully (swipe it away) and open it again from the icon. **You should see** the week, with your blocks, in a few seconds. **If not** (a white page, or Safari's "not connected"): the service worker isn't precaching what it should. The reminder work changed the service worker; tell the developer this at once, whatever else passes. Turn airplane mode off again.
22. Settings → **Data and account**, the **Sync** row: **You should see** "Sync is part of Pro". That confirms **A** is a free account. If it syncs instead, A has Pro and this test proves nothing about free accounts; use a different account.

---

## Stage 6 — The reminder, on the phone, on a free account

This is the most important step in the whole feature. A free account can't sync, so its devices hold different weeks. Reminders have to reach it anyway.

23. In the app, open a block that starts about 8 minutes from now; if none is, add one. Turn **Remind me** on. iPhone asks to allow notifications: **Allow**. Choose **5 minutes** from the lead-time choices. **You should see** the switch on, a bell on the block, no sentence under the switch. **If not**, the same readings as step 8, and in addition:
    - "Add Rebalance to your Home Screen to get reminders": you opened it from Safari, not the icon.
    - Notifications prompt doesn't appear at all and the switch reads off: the permission may already be denied (iPhone Settings → Notifications → Rebalance).
24. Table Editor: `push_subscriptions` now holds the phone's row (an endpoint that begins `https://web.push.apple.com/`) and `reminders` has the block's row, `sent_at` empty. **If not**: as steps 9 and 10.
25. **Lock the phone**, put it down and wait until a minute after the reminder is due.
26. **You should see**: the notification, with the block's name, on the lock screen. Then, in the SQL Editor, `{"sent":1,...}` in `net._http_response` and `sent_at` filled. Tap the notification: Rebalance opens. **If not**, read what is true, in this order:

    | What you see | What broke |
    |---|---|
    | `sent_at` empty, no `net._http_response` row for that minute | The cron: the job didn't run (`select * from cron.job_run_details order by start_time desc limit 5;`) |
    | `403` in the response | The key in Part 5 isn't the `service_role` one |
    | `500` in the response | The function: read its Logs for the message |
    | `200`, `failed:1`, Logs say `push refused web.push.apple.com 401` or `403` | The signature or the key pair: the public key in the build and the private key in the secrets are from different pairs, or the signing is wrong. Apple is stricter than Chrome here. Tell the developer the status |
    | `200`, `failed:1`, Logs say `push refused ... 400` | The request body or headers: tell the developer the status |
    | `200`, `dropped:1` and `reminder dropped` in Logs | The push was never tried: the row was already more than ten minutes past due (clock, or the cron lagged) |
    | `200`, `sent:1`, `sent_at` filled, **no notification** | **The push was accepted and shown nowhere.** Not the key and not the cron. Check iPhone Settings → Notifications → Rebalance (Allow, Lock Screen), Focus modes, and that you opened the app from the icon. If all are right, and Stage 3 step 12 showed a notification on the computer, the likely cause is the encryption or body as Apple reads it; tell the developer it was a 201 with nothing shown on an iPhone. |
    | Notification arrives, but tapping it doesn't open Rebalance, or opens a blank page | The service worker's click handler |
    | Notification arrives, but it names the wrong block, or says nothing useful | The title and body written by the app: check the `reminders` row's `title` and `body` |

27. **Not twice.** Open and close Rebalance five times over the next three minutes. **You should see** no second notification, and `sent_at` unchanged.
28. **Moving it re-arms it.** Move the block a few minutes later, or change its lead time to a time still ahead, and let it pass. **You should see** `sent_at` clear, then a second notification at the new time. **If not**: a moved reminder never rings again; tell the developer.

---

## Stage 6b — The Stop button

After step 28, while this phone is registered:

28b. Settings → **Data and account** → Reminders → **Stop on this device**. **You should see** the row's sentence change to "This device isn't receiving reminders...", and the `push_subscriptions` row for this phone (and its reminders) gone. **If not**: the row survives (the delete or unsubscribe failed; the sender's cleanup would catch it later). Then turn a reminder on again from a block before Stage 7.

---

## Stage 7 — Taking permission away

The row-level rules make a rotated or dead reminder undeletable from the app, so the sender's "gone" cleanup is the only thing that ever clears it. Nothing tests it but this.

29. With the phone's reminder from Stage 6 re-armed (do step 28 again, or set another block's reminder), go to the iPhone's **Settings → Notifications → Rebalance** and turn **Allow Notifications** off. Leave a reminder due.
30. Wait until it is due and one more minute. In the SQL Editor:

    ```sql
    select id, status_code, content, created from net._http_response order by created desc limit 5;
    select count(*) from public.push_subscriptions where endpoint like '%apple%';
    select count(*) from public.reminders where endpoint like '%apple%';
    ```

    **You should see** `{"sent":0,"dropped":0,"gone":1,"failed":0}` in one response, and both counts `0`. That proves the "gone" answer was recognised, the delete by endpoint worked, and the reminders went with it (the cascade). **If not:**
    - `gone:0`, `sent:1`: Apple still accepted the push, so turning notifications off in Settings doesn't make Apple answer "gone" (what it does here is not guaranteed). Try instead **removing Rebalance from the Home Screen** (or Settings → Safari → Advanced → Website Data → remove the site), then wait another minute. Record which action gave `gone:1`.
    - `gone:1` but a count isn't 0: the delete didn't take (Logs say `gone subscriptions not deleted`), or the cascade isn't in force: re-check Stage 1's first query.
    - `failed:1`, Logs say a status other than 404 or 410: Apple said something else; record the status, it may need adding to what counts as gone.
31. If you removed the app in the last step, add it to the Home Screen again. Turn notifications back on in Settings, open Rebalance, open the block. **Write down what the switch reads and whether the `push_subscriptions` row comes back on its own** within a minute. Either is acceptable; this is information. (What the switch reads *right after step 29*, before the sender ran, is "Notifications are off…", whatever happened on the server. Don't count that as proof of the cleanup; the row counts above are the proof.)

---

## Stage 8 — What the phone says when notifications are off

The sentence for "denied" currently depends on the window's width (under 900 px reads as a phone), not on whether the app is installed. So a narrow desktop window says "your phone's settings". **Do not change anything; write down what you see.** If the phone shows the wrong one, the fix is known (`matchMedia("(display-mode: standalone)")`, in three places), but it should be a decision, not a side effect.

32. On the phone, notifications off for Rebalance (Stage 7 step 29, or again now), open a block. **Write down the sentence under the switch.** **Expected**: "Notifications are off for Rebalance in your phone's settings". Also write down what Settings → Reminders says.
33. On the computer, in a normal wide window, with the site's notifications blocked in the browser's site settings: **Expected**: "Notifications are off for Rebalance in your browser settings".
34. Make that computer window narrow (under about 900 px). **Write down which of the two sentences it says.** Expected today: the phone's one, which is wrong for a desktop window.

Turn notifications on again afterwards in both places.

---

## What to send back

A line per stage, pass or fail. For a failure, the **exact** text: the response `status_code` and `content`, the function Logs line, the Console line, or the sentence the app showed. A failure at any stage points at one part (the row beside each *If not*), so a report of "stage 6, 200, `sent:1`, no notification, the phone Settings all on" is enough to find it. Also: what Stage 7 needed to produce `gone:1`, and what Stage 8 showed.

## The one thing this guide can't check

The privacy page on **rebalanceweek.com** has to say that reminders store a block's name and time until they are sent. That page is in the **site repo**, not this one, and it is still to be written.
