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
  | { kind: "unsupported" }; // no service worker or no push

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

// Postgres duplicate key (23505) on the endpoint, or the RLS refusal (42501) an upsert gets when the
// conflicting row belongs to someone else: either way, this endpoint is taken by another account.
export const isEndpointTaken = (error: { code?: string } | null): boolean =>
  error?.code === "23505" || error?.code === "42501";

export const urlBase64ToBytes = (b64url: string): Uint8Array => {
  const b64 = (b64url + "=".repeat((4 - (b64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

// ---- browser ----

let client: SupabaseClient | null = supabase;
/** tests only: swap the backend */
export const __setClientForTests = (c: SupabaseClient | null) => {
  client = c;
};

const isIos = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const baseFacts = (): Omit<PushFacts, "endpoint"> => ({
  hasServiceWorker: typeof navigator !== "undefined" && "serviceWorker" in navigator,
  hasNotification: typeof Notification !== "undefined",
  hasPushManager: typeof PushManager !== "undefined",
  isIos: typeof navigator !== "undefined" && isIos(),
  permission: typeof Notification !== "undefined" ? Notification.permission : null,
});

/** Never asks. Reads permission and the existing subscription. */
export const pushState = async (): Promise<PushState> => {
  const base = baseFacts();
  let endpoint: string | null = null;
  if (base.hasServiceWorker && base.hasNotification && base.hasPushManager) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      endpoint = (await reg?.pushManager.getSubscription())?.endpoint ?? null;
    } catch {
      endpoint = null;
    }
  }
  return decidePushState({ ...base, endpoint });
};

const subscribeNow = async (reg: ServiceWorkerRegistration): Promise<PushSubscription> => {
  const key = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim();
  if (!key) throw new Error("VITE_VAPID_PUBLIC_KEY is not set");
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(key) as BufferSource });
};

const rowOf = (userId: string, sub: PushSubscription) => {
  const j = sub.toJSON();
  return { user_id: userId, endpoint: sub.endpoint, p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" };
};

/** Call from a tap, never on load: the browser only shows its prompt for a gesture. */
export const askAndSubscribe = async (): Promise<PushState> => {
  const before = await pushState();
  // "ready" is not a reason to stop: the existing subscription may have no row for THIS account
  if (before.kind !== "askable" && before.kind !== "ready") return before;
  if (!client) return before;
  const { data } = await client.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return before; // reminders need an account; nothing is asked or stored signed out

  if (Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted")
    return pushState();

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = (await reg.pushManager.getSubscription()) ?? (await subscribeNow(reg));
    let { error } = await client.from("push_subscriptions").upsert(rowOf(userId, sub), { onConflict: "endpoint" });
    if (isEndpointTaken(error)) {
      // A subscription belongs to the browser, not the person, so its endpoint survives sign-out; a
      // second account on this device hits a row it cannot see. Take a fresh endpoint, once.
      await sub.unsubscribe();
      sub = await subscribeNow(reg);
      ({ error } = await client.from("push_subscriptions").upsert(rowOf(userId, sub), { onConflict: "endpoint" }));
    }
    if (error) {
      await sub.unsubscribe().catch(() => false); // never leave a subscription with no row behind it
      return pushState();
    }
  } catch (e) {
    console.warn("push subscribe failed", e);
  }
  return pushState();
};

/** What sign-out calls: the row and the subscription always go together (its reminders cascade). */
export const dropDevice = async (endpoint: string): Promise<void> => {
  try {
    await client?.from("push_subscriptions").delete().eq("endpoint", endpoint);
  } catch (e) {
    console.warn("push row delete failed", e);
  }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
  } catch (e) {
    console.warn("push unsubscribe failed", e);
  }
};
