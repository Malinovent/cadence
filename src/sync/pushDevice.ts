// This device's side of notifications: can it receive them, asking once from a tap, registering the
// push subscription, and noticing when permission was taken away. Browser-facing, so it lives here and
// not in src/lib/. Unlike the sync engine it is NOT behind Pro: reminders need an account, nothing more.
// Keyed per device (the push endpoint), never per person.
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "./client";

export type PushState =
  | { kind: "ready"; endpoint: string }
  | { kind: "askable" } // supported, not yet asked (or asked and dismissed)
  | { kind: "denied" } // the person said no, or turned it off in system settings
  | { kind: "needs-install" } // iPhone in a Safari tab: no Notification at all
  | { kind: "unsupported" } // no service worker or no push
  | { kind: "signed-out" }; // a device with a subscription but no account to own it can receive nothing

// ---- pure decisions ----

export type PushFacts = {
  hasServiceWorker: boolean;
  hasNotification: boolean;
  hasPushManager: boolean;
  isIos: boolean;
  permission: NotificationPermission | null;
  endpoint: string | null; // the existing subscription, if any
};

// Permission wins over the subscription: one that survives after permission was revoked is not ready.
export const decidePushState = (f: PushFacts): PushState => {
  if (!f.hasServiceWorker) return { kind: "unsupported" };
  if (!f.hasNotification || !f.hasPushManager) {
    // iOS only exposes push to an installed web app, so there it is fixable; elsewhere it is not
    return { kind: f.isIos ? "needs-install" : "unsupported" };
  }
  if (f.permission === "denied") return { kind: "denied" };
  if (f.permission === "granted" && f.endpoint) return { kind: "ready", endpoint: f.endpoint };
  return { kind: "askable" };
};

export const urlBase64ToBytes = (b64url: string): Uint8Array => {
  const b64 = (b64url + "=".repeat((4 - (b64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

// ---- browser ----

type Db = SupabaseClient | null;

const isIos = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const baseFacts = (): Omit<PushFacts, "endpoint"> => ({
  hasServiceWorker: typeof navigator !== "undefined" && "serviceWorker" in navigator,
  hasNotification: typeof Notification !== "undefined",
  hasPushManager: typeof PushManager !== "undefined",
  isIos: typeof navigator !== "undefined" && isIos(),
  permission: typeof Notification !== "undefined" ? Notification.permission : null,
});

/**
 * The endpoint of the subscription this device actually holds, whatever permission now says about
 * it: a revoked device still has one, and its row still has to be able to go.
 */
const currentEndpoint = async (): Promise<string | null> => {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    return (await reg?.pushManager.getSubscription())?.endpoint ?? null;
  } catch {
    return null;
  }
};

const signedInUser = async (c: Db): Promise<string | null> => {
  if (!c) return null;
  try {
    return (await c.auth.getSession()).data.session?.user.id ?? null;
  } catch {
    return null;
  }
};

/**
 * Never asks. Reads permission, the existing subscription and the session: a device with no account
 * is "signed-out", never "ready" (the switch must not read as on when nothing can arrive).
 */
export const pushState = async (c: Db = supabase): Promise<PushState> => {
  const base = baseFacts();
  const endpoint =
    base.hasServiceWorker && base.hasNotification && base.hasPushManager ? await currentEndpoint() : null;
  const state = decidePushState({ ...base, endpoint });
  if ((state.kind === "ready" || state.kind === "askable") && !(await signedInUser(c))) return { kind: "signed-out" };
  return state;
};

const subscribeNow = (reg: ServiceWorkerRegistration, key: string): Promise<PushSubscription> =>
  reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(key) as BufferSource });

const rowOf = (userId: string, sub: PushSubscription) => {
  const j = sub.toJSON();
  const p256dh = j.keys?.p256dh;
  const auth = j.keys?.auth;
  if (!p256dh || !auth) throw new Error("push subscription has no keys"); // an empty row could never be encrypted for
  return { user_id: userId, endpoint: sub.endpoint, p256dh, auth };
};

const save = async (c: SupabaseClient, userId: string, sub: PushSubscription) =>
  (await c.from("push_subscriptions").upsert(rowOf(userId, sub), { onConflict: "endpoint" })).error;

const NOT_READY: PushState = { kind: "askable" };

// Unsubscribing is half of keeping a subscription and its row together, so a refusal (false) gets one
// more try; the caller is told whether it is gone.
const release = async (sub: PushSubscription): Promise<boolean> => {
  for (let i = 0; i < 2; i++) {
    try {
      if (await sub.unsubscribe()) return true;
    } catch {
      // try again, then report
    }
  }
  console.warn("push unsubscribe did not take", sub.endpoint);
  return false;
};

// A duplicate key is the endpoint taken by another account. A bare RLS refusal (42501) is the same
// thing for an upsert onto a hidden row, but also what an expired token gets, and rotating then would
// destroy a working subscription: so it counts only if the server still knows who we are.
const endpointHeldByAnother = async (c: SupabaseClient, error: { code?: string }): Promise<boolean> => {
  if (error.code === "23505") return true;
  if (error.code !== "42501") return false;
  try {
    const { data, error: authError } = await c.auth.getUser();
    return !authError && !!data.user;
  } catch {
    return false;
  }
};

/**
 * Call from a tap, never on load: the browser only shows its prompt for a gesture. Returns "ready"
 * only once this device's row is stored; every failure after the prompt reads as "askable", and a
 * subscription this call made is never left behind without a row.
 */
export const askAndSubscribe = async (c: Db = supabase): Promise<PushState> => {
  const before = await pushState(c);
  if (before.kind !== "askable" && before.kind !== "ready") return before; // includes signed-out
  const userId = await signedInUser(c);
  if (!c || !userId) return { kind: "signed-out" };
  const key = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim();
  if (!key) {
    console.warn("VITE_VAPID_PUBLIC_KEY is not set");
    return { kind: "unsupported" }; // checked before asking: a grant that can never subscribe is a prompt wasted
  }
  // getRegistration, not .ready: ready never settles when no worker is registered (dev, a 404 worker).
  // Checked before the prompt too: a spent grant with nothing to subscribe on cannot be asked again.
  let reg: ServiceWorkerRegistration | undefined;
  try {
    reg = await navigator.serviceWorker.getRegistration();
  } catch {
    reg = undefined;
  }
  if (!reg) return { kind: "unsupported" };
  if (Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted")
    return pushState(c);

  let created: PushSubscription | null = null; // made by this call: it must never outlive a failure
  try {
    const existing = await reg.pushManager.getSubscription();
    let sub = existing ?? (created = await subscribeNow(reg, key));
    let error = await save(c, userId, sub);
    // Only a subscription that pre-existed this call can belong to another account: it survives
    // sign-out, and its row is hidden from us. A fresh endpoint cannot collide.
    if (error && existing && (await endpointHeldByAnother(c, error))) {
      if (!(await release(existing))) return NOT_READY; // still live with no row of ours
      sub = created = await subscribeNow(reg, key);
      error = await save(c, userId, sub);
    }
    if (error) {
      console.warn("push subscription not stored", error);
      // one that pre-existed may be working (a transient failure or an expired token): leave it
      if (created) await release(created);
      return NOT_READY;
    }
    return { kind: "ready", endpoint: sub.endpoint };
  } catch (e) {
    console.warn("push subscribe failed", e);
    if (created) await release(created);
    return NOT_READY;
  }
};

/**
 * Stops reminders on this device, row and subscription together, for a named endpoint: Settings →
 * "Stop on this device" (src/components/SettingsView.tsx) calls it with the one it is showing, and
 * `dropThisDevice` below with whatever this device holds.
 *
 * The row goes first, while the session can still delete it. It unsubscribes even when that delete
 * fails (signed out already, offline, refused): a live subscription must not outlive the sign-out
 * for the next person on this device, and an orphaned row then only points at a dead endpoint,
 * which the sender prunes on its first 404/410.
 */
export const dropDevice = async (endpoint: string, c: Db = supabase): Promise<void> => {
  try {
    const res = await c?.from("push_subscriptions").delete().eq("endpoint", endpoint);
    if (res?.error) console.warn("push row delete failed", res.error);
  } catch (e) {
    console.warn("push row delete failed", e);
  }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) await release(sub);
  } catch (e) {
    console.warn("push unsubscribe failed", e);
  }
};

/**
 * What sign-out calls: src/sync/engine.ts's `signOut` runs this (injected by src/sync/useSync.ts)
 * before the session goes, so this device's row and subscription leave with the account.
 *
 * Without it the browser keeps its subscription, the `push_subscriptions` row survives, the push
 * service therefore never answers 410 and the prune never fires — and the reminders already
 * uploaded, up to a fortnight of block titles and times, keep arriving on a device the account has
 * left. On a shared device that is the previous person's blocks on someone else's lock screen.
 *
 * Read from the subscription rather than from `pushState`, so a device whose permission was revoked
 * loses its row too. A device that never subscribed has nothing to drop, which is not a failure.
 */
export const dropThisDevice = async (c: Db = supabase): Promise<void> => {
  const endpoint = await currentEndpoint();
  if (!endpoint) return;
  await dropDevice(endpoint, c);
};
