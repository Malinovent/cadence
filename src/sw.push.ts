/// <reference lib="webworker" />
// The notification half of the service worker: what an arriving push shows, and what a tap on it
// does. Separate from sw.ts so `npm test` can reach it — importing sw.ts would run the precache
// setup, which needs a real worker. sw.config.test.ts pins that sw.ts still registers both of these.

declare const self: ServiceWorkerGlobalScope;

/** What send-reminders puts in a push (supabase/functions/send-reminders/index.ts). */
export type RemindPayload = { title?: string; body?: string; blockId?: string };

// Structural, not the DOM's PushEvent / NotificationEvent: only these members are touched, and a
// test can then hand over a plain object. A real event still satisfies them, so the registrations
// in sw.ts typecheck.
type PushLike = { data: { json(): unknown } | null; waitUntil(p: Promise<unknown>): void };
type NotificationClickLike = { notification: { close(): void }; waitUntil(p: Promise<unknown>): void };

const payloadOf = (event: PushLike): RemindPayload => {
  try {
    const value: unknown = event.data?.json();
    return value && typeof value === "object" ? (value as RemindPayload) : {};
  } catch {
    return {}; // not our payload, or not JSON at all
  }
};

export const onPush = (event: PushLike): void => {
  const { title, body, blockId } = payloadOf(event);
  // No title, nothing to show. The worker invents no line of its own: both lines are written on the
  // server in the person's own language, and a fallback here could only ever be in one of them.
  //
  // This also leaves the push unacknowledged, and the subscription is `userVisibleOnly: true`, so
  // Chrome then shows its own "this site has been updated in the background" notice in its place.
  // Unreachable from this sender — send-reminders sends a title with every push, and anything else
  // arriving here is not ours — so showing nothing is still right; a reminder is never lost to it.
  if (!title) return;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      // One notification per block: a shared tag would let two blocks starting the same minute
      // replace each other, so only the last would be seen.
      tag: blockId,
      // Relative to the worker, i.e. <base>pwa-192x192.png. No monochrome badge art exists yet, so
      // the same icon stands in; Android masks it down to a silhouette.
      icon: "pwa-192x192.png",
      badge: "pwa-192x192.png",
    }),
  );
};

/** Focuses the Rebalance window that is already open, or opens one at the app's own base. */
const openRebalance = async (): Promise<void> => {
  const scope = self.registration.scope; // <base> as an absolute URL, e.g. https://rebalanceweek.com/app/
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const open = windows.find((client) => client.url.startsWith(scope));
  if (open) {
    await open.focus();
    return;
  }
  await self.clients.openWindow(scope);
};

export const onNotificationClick = (event: NotificationClickLike): void => {
  event.notification.close();
  event.waitUntil(openRebalance());
};
