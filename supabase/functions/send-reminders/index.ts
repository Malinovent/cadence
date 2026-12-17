// send-reminders: the one thing that actually sends a block reminder.
//
// pg_cron calls this every minute through pg_net, with the project's service_role key (the cron line
// is at the bottom of supabase/schema.sql; docs/REMINDERS_SETUP.md is the click-through). It takes
// the reminders that are armed and due, sends each to the one device its row names, marks it sent,
// and deletes any subscription the push service reports as gone.
//
// Reminders are free: nothing here looks at Pro. Rows are keyed per device (the push endpoint),
// never per person, so one account's two devices never take each other's reminders.
//
// Every secret is read from the environment and none of them lives in this repository: VAPID_PUBLIC_KEY,
// VAPID_PRIVATE_KEY and VAPID_SUBJECT are function secrets JP sets, and SUPABASE_URL /
// SUPABASE_SERVICE_ROLE_KEY are injected by Supabase into every Edge Function.
//
// This file cannot run outside Supabase, so it holds as little judgement as possible: what to send,
// how to wrap it and what an answer means all live in ./push.ts, which `npm test` does run.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { importVapidKeys, isGone, isTooLate, sendWebPush, type PushSubscriptionRow } from "./push.ts";

/** At most this many in one run: what a minute's worth of sending fits in, one after another. */
const MAX_PER_RUN = 200;

type ReminderRow = { endpoint: string; block_id: string; at: string; title: string; body: string };

const env = (name: string): string => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A push service's host, which is all that is worth logging: an endpoint identifies a device. */
const hostOf = (endpoint: string): string => {
  try {
    return new URL(endpoint).host;
  } catch {
    return "?";
  }
};

Deno.serve(async (req: Request): Promise<Response> => {
  try {
    const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
    // Only the scheduled call gets in. Supabase checks the bearer token is a valid project token;
    // this asks for the service_role key itself, so an anon key off the open internet is not enough.
    if (req.headers.get("Authorization") !== `Bearer ${serviceKey}`) return json({ error: "forbidden" }, 403);

    const db = createClient(env("SUPABASE_URL"), serviceKey, { auth: { persistSession: false } });
    const now = new Date();

    const { data: due, error } = await db
      .from("reminders")
      .select("endpoint, block_id, at, title, body")
      .is("sent_at", null)
      .lte("at", now.toISOString())
      .order("at", { ascending: true })
      .limit(MAX_PER_RUN);
    if (error) return json({ error: error.message }, 500);
    const rows = (due ?? []) as ReminderRow[];
    if (rows.length === 0) return json({ sent: 0, dropped: 0, gone: 0, failed: 0 });

    // Two queries rather than one embedded select: reminders reach push_subscriptions through a
    // composite foreign key, and naming that relation to PostgREST is the kind of detail that breaks
    // quietly. A minute's worth of due reminders is a handful of rows.
    const { data: subs, error: subsError } = await db
      .from("push_subscriptions")
      .select("endpoint, p256dh, auth")
      .in("endpoint", [...new Set(rows.map((r) => r.endpoint))]);
    if (subsError) return json({ error: subsError.message }, 500);
    const devices = new Map((subs ?? []).map((s) => [s.endpoint as string, s as PushSubscriptionRow]));

    const vapid = {
      keys: await importVapidKeys(env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY")),
      subject: env("VAPID_SUBJECT"),
    };
    const deps = { fetch, now: () => new Date() };

    const gone = new Set<string>(); // endpoints the push service says no longer exist
    let sent = 0;
    let dropped = 0;
    let failed = 0;

    // Marked as each one is dealt with, not in one batch at the end: a run cut short part way
    // through would otherwise send every delivered reminder again on the next minute.
    const markSent = async (row: ReminderRow): Promise<void> => {
      const { error: markError } = await db
        .from("reminders")
        .update({ sent_at: new Date().toISOString() })
        .eq("endpoint", row.endpoint)
        .eq("block_id", row.block_id)
        // Still the same armed reminder: a device that re-uploaded while this run was sending may
        // have re-armed this row for a new moment (set_reminders clears sent_at when the moment
        // moves), and stamping that one sent would silently swallow the next reminder.
        .is("sent_at", null)
        .eq("at", row.at);
      // Left armed when that fails: the row is never lost, but the person pays for it — the next
      // minute sends a reminder that was already delivered, and the device's `tag` only folds the
      // two together while the first is still on screen. Rare (a write that fails right after a
      // successful send) and better than the alternative, which is a reminder that never arrives.
      if (markError) console.error("reminder not marked sent", hostOf(row.endpoint), markError.message);
    };

    for (const row of rows) {
      if (gone.has(row.endpoint)) continue; // its rows go with the subscription below
      // Marked sent without being delivered: a reminder hours late is worse than none at all, and
      // leaving it armed would send it the moment the device came back.
      if (isTooLate(new Date(row.at), now)) {
        // Logged like the other two endings: in the table a dropped row and a delivered one both
        // read as sent, so the log is the only place the difference survives.
        console.info("reminder dropped, more than ten minutes late", hostOf(row.endpoint), row.at);
        await markSent(row);
        dropped++;
        continue;
      }
      const device = devices.get(row.endpoint);
      if (!device) {
        failed++; // the foreign key makes this impossible; counted rather than assumed away
        continue;
      }
      let status: number;
      try {
        status = await sendWebPush(
          device,
          { title: row.title, body: row.body, blockId: row.block_id },
          vapid,
          deps,
        );
      } catch (e) {
        console.error("push failed to send", hostOf(row.endpoint), e);
        failed++;
        continue;
      }
      if (isGone(status)) {
        // The only place this row can be cleared from: after a device rotates its endpoint, the
        // stale subscription may belong to an account whose client can no longer see it.
        gone.add(row.endpoint);
        continue;
      }
      if (status >= 200 && status < 300) {
        await markSent(row);
        sent++;
      } else {
        // busy or refused: left armed, so the next minute tries again until it is too late
        console.warn("push refused", hostOf(row.endpoint), status);
        failed++;
      }
    }

    if (gone.size > 0) {
      // Its reminders cascade (supabase/schema.sql).
      const { error: pruneError } = await db.from("push_subscriptions").delete().in("endpoint", [...gone]);
      if (pruneError) console.error("gone subscriptions not deleted", pruneError.message);
    }

    return json({ sent, dropped, gone: gone.size, failed });
  } catch (e) {
    console.error("send-reminders failed", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
