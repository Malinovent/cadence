// Whether this device's reminders are reaching the server. The upload lane (reminders.ts) is the
// only writer; the switch on a block and the Settings row are the readers.
//
// A holder here rather than a prop or a context: the lane is framework-free and mounted once in
// App, while the readers sit several levels below it, and an upload every minute must not re-render
// the whole app. Same shape as the other device-only state in src/state (sound.ts), with a
// subscription so useSyncExternalStore can read it.
import { useSyncExternalStore } from "react";
import type { ReminderUpload } from "../lib/remindUi";

let upload: ReminderUpload = "idle";
const listeners = new Set<() => void>();

export const getReminderUpload = (): ReminderUpload => upload;

/** "idle" whenever there is nothing to vouch for: not subscribed, or the lane isn't running. */
export function setReminderUpload(next: ReminderUpload): void {
  if (next === upload) return;
  upload = next;
  for (const fn of [...listeners]) fn();
}

export function subscribeReminderUpload(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export const useReminderUpload = (): ReminderUpload =>
  useSyncExternalStore(subscribeReminderUpload, getReminderUpload, getReminderUpload);
