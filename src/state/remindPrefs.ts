// Block reminders on this device (JP, 2026-12-16): whether this device takes reminders at all
// (`cadence:remind:device`: "on", "off", or unset until the first block asks), and the notes
// already shown (`cadence:remind:fired`), so a note goes once per block and start time.
//
// TEST VERSION: there is no server here, so nothing reaches a locked phone. While the app is
// open, a note shows inside the app, and also as a browser notification where this page may show
// one. The real thing (a push subscription, a server that sends on time) is in the plan, not here.
import { useSyncExternalStore } from "react";

export type RemindDevice = "on" | "off" | null;
const DEVICE = "cadence:remind:device";
const FIRED = "cadence:remind:fired";

const read = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    // storage unavailable: lasts until the page closes
  }
};

let device: RemindDevice = ((v) => (v === "on" || v === "off" ? v : null))(read(DEVICE));
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const readRemindDevice = (): RemindDevice => device;
export function writeRemindDevice(v: RemindDevice): void {
  device = v;
  write(DEVICE, v);
  emit();
}
export const useRemindDevice = (): RemindDevice =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => device,
    () => device,
  );

// ---------------------------------------------------------------- notes shown

export type Note = { id: string; title: string; body: string };
const noteListeners = new Set<(n: Note) => void>();
export const onNote = (l: (n: Note) => void): (() => void) => {
  noteListeners.add(l);
  return () => noteListeners.delete(l);
};

/** A browser notification where this page may show one (never inside a frame, where it can't). */
const canNotify = (): boolean => {
  try {
    return typeof Notification !== "undefined" && window.self === window.top;
  } catch {
    return false;
  }
};

/** Ask the browser, from a tap, where it can ask. In the test version the answer only decides
 *  whether notes also show outside the app; they always show inside it. */
export async function askBrowser(): Promise<void> {
  if (!canNotify() || Notification.permission !== "default") return;
  try {
    await Notification.requestPermission();
  } catch {
    // an old browser without the promise form: nothing to wait for
  }
}

export function showNote(n: Note): void {
  noteListeners.forEach((l) => l(n));
  if (canNotify() && Notification.permission === "granted") {
    try {
      new Notification(n.title, { body: n.body, tag: n.id });
    } catch {
      // some phones only allow notes from a service worker: the in-app note still shows
    }
  }
}

const firedSet = (): Set<string> => {
  try {
    const v = JSON.parse(read(FIRED) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
};
/** Marks a note as shown; false when it was already. Keeps the last 100. */
export function markFired(key: string): boolean {
  const s = firedSet();
  if (s.has(key)) return false;
  write(FIRED, JSON.stringify([...s, key].slice(-100)));
  return true;
}
