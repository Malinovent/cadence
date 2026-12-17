// The upload lane for block reminders: this device works out which of its blocks have reminders coming
// up and sends the server just what a notification needs. Deliberately NOT part of the sync engine and
// NOT behind Pro: reminders need an account, nothing more, and a free account's devices hold different
// weeks, so each device replaces only its own rows (keyed by its push endpoint).
import type { SupabaseClient } from "@supabase/supabase-js";
import { dueReminders } from "../lib/remind";
import type { LibWords } from "../lib/words";
import type { CadenceStore } from "../state/store";
import { askAndSubscribe, pushState, type PushState } from "./pushDevice";
import { setReminderUpload } from "./reminderUpload";

export const REMINDERS_DEBOUNCE_MS = 1500;

// The exact text set_reminders raises (supabase/schema.sql) when the endpoint has no row of this
// account's in push_subscriptions. A test pins that this text is still in the schema.
export const NOT_YOUR_DEVICE = "set_reminders: not your device";

export type ReminderLane = { start(): void; stop(): void; refresh(): void };

export type ReminderLaneDeps = {
  store: CadenceStore;
  client: SupabaseClient | null;
  now: () => Date;
  /** The wording of the notification, read at upload time: the language is a live choice. */
  words: () => LibWords;
  debounceMs?: number;
  /** Test seam: the device side (defaults to the real pushDevice functions). */
  push?: {
    pushState: (c?: SupabaseClient | null) => Promise<PushState>;
    askAndSubscribe: (c?: SupabaseClient | null) => Promise<PushState>;
  };
};

type RpcError = { code?: string; message?: string };

/**
 * True only for "this endpoint has no row of this account's". An ordinary RLS refusal, "not signed in"
 * and an expired token are all 42501 too, so the code alone proves nothing: the message must be the
 * function's own, and the server must still know who we are (an expired token would otherwise read as
 * a missing device and set off a re-registration for nothing).
 */
export const isEndpointNotRegistered = async (c: SupabaseClient, error: RpcError): Promise<boolean> => {
  if (error.code !== "42501" || !error.message?.includes(NOT_YOUR_DEVICE)) return false;
  try {
    const { data, error: authError } = await c.auth.getUser();
    return !authError && !!data.user;
  } catch {
    return false;
  }
};

export function createReminderLane(deps: ReminderLaneDeps): ReminderLane {
  const { store, client, now } = deps;
  const debounceMs = deps.debounceMs ?? REMINDERS_DEBOUNCE_MS;
  const push = deps.push ?? { pushState, askAndSubscribe };

  let running = false;
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let again: "force" | "changed" | null = null; // asked for while an upload was running
  let lastSent: string | null = null; // endpoint + set last accepted; a store change that leaves it alone sends nothing

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const send = async (c: SupabaseClient, endpoint: string, body: string): Promise<RpcError | null> => {
    try {
      const { error } = await c.rpc("set_reminders", { p_endpoint: endpoint, p_reminders: JSON.parse(body) });
      return error ?? null;
    } catch (e) {
      return { message: String(e) };
    }
  };

  const upload = async (force: boolean): Promise<void> => {
    if (!client || !running) return;
    const state = await push.pushState(client);
    if (!running || state.kind !== "ready") {
      lastSent = null; // whatever the server holds is not ours to vouch for any more
      setReminderUpload("idle"); // nothing to report: this device isn't subscribed
      return;
    }
    let endpoint = state.endpoint;
    const body = JSON.stringify(
      dueReminders(store.getSnapshot().data, now(), deps.words()).map((r) => ({ blockId: r.blockId, at: r.at.toISOString(), title: r.title, body: r.body })),
    );
    if (!force && lastSent === endpoint + "\n" + body) return;
    let error = await send(client, endpoint, body);
    if (error && (await isEndpointNotRegistered(client, error))) {
      // The device holds a subscription whose server row is gone: register it again, retry ONCE.
      if (!running) return; // stopped mid-flight: a re-registration now has no lane left to follow it up
      const healed = await push.askAndSubscribe(client);
      if (!running) return;
      if (healed.kind !== "ready") {
        setReminderUpload("failed"); // the device could not be registered again: still not arriving
        return;
      }
      endpoint = healed.endpoint;
      error = await send(client, endpoint, body);
    }
    if (error) {
      console.warn("reminders not uploaded", error);
      lastSent = null;
      // Every failure self-healing does not cover ends here: an ordinary refusal, an expired token,
      // the server down. The switch must be able to say so rather than read as on for nothing.
      setReminderUpload("failed");
      return;
    }
    lastSent = endpoint + "\n" + body;
    setReminderUpload("sent");
  };

  // Single flight: a request made while one is running is remembered and run once afterwards.
  const run = async (force: boolean): Promise<void> => {
    if (inFlight) {
      again = force || again === "force" ? "force" : "changed";
      return;
    }
    inFlight = true;
    try {
      await upload(force);
    } catch (e) {
      console.warn("reminders not uploaded", e);
      setReminderUpload("failed");
    } finally {
      inFlight = false;
    }
    const next = again;
    again = null;
    if (next && running) void run(next === "force");
  };

  /** An upload now, whether or not anything changed: the page came back, the day rolled over. */
  const refresh = () => {
    if (!running) return;
    clearTimer();
    void run(true);
  };

  const onStoreChange = () => {
    if (!running) return;
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      void run(false);
    }, debounceMs);
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") refresh();
  };
  // Setting a reminder while offline is an ordinary thing to do in a local-first app: that upload
  // fails, and without this nothing would try again until the day rolled over or something else
  // changed. The sync engine's lane has had the same trigger all along (src/sync/useSync.ts).
  const onOnline = () => refresh();

  return {
    start() {
      if (running) return;
      running = true;
      unsubscribe = store.subscribe(onStoreChange);
      if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
      if (typeof window !== "undefined") window.addEventListener("online", onOnline);
      void run(true);
    },
    stop() {
      running = false;
      clearTimer();
      unsubscribe?.();
      unsubscribe = null;
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      if (typeof window !== "undefined") window.removeEventListener("online", onOnline);
      again = null;
      lastSent = null;
      setReminderUpload("idle"); // a stopped lane vouches for nothing
    },
    refresh,
  };
}
