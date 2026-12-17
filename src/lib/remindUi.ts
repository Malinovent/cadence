// What the "Remind me" control shows, and what Settings says about this device. Pure: the
// components render what these return and wire the taps.
//
// The one rule behind all of it (SPEC, block reminders, design anti-goals): the switch must never
// read as on when this device can't actually receive anything. So the block's own `remind` is never
// enough on its own — this device's push state decides, and a reminder that isn't reaching the
// server says so instead of looking like success.
import type { PushState } from "../sync/pushDevice";
import { REMIND_PRESETS } from "./remind";

/** Whether this device's reminders are reaching the server (src/sync/reminderUpload.ts). */
export type ReminderUpload = "idle" | "sent" | "failed";

/** The sentence to show, named by its key in `m.editor` so both places say the same thing. */
export type RemindNote =
  | "remindNeedsAccount"
  | "remindNeedsInstall"
  | "remindDenied"
  | "remindUnsupported"
  | "remindNotReaching";

export type RemindControl = {
  /** the switch's pressed state */
  on: boolean;
  /** false: a tap would not help, or this device's state isn't known yet */
  enabled: boolean;
  /** show the lead-time picker */
  picker: boolean;
  note: RemindNote | null;
  /** offer the way to an account: the only thing that helps when signed out */
  signIn: boolean;
};

/** The lead time the switch turns on with, and the most the data model keeps (src/lib/model.ts). */
export const REMIND_DEFAULT = 15;
export const REMIND_MAX = 1440;

const blocked = (note: RemindNote, signIn = false): RemindControl => ({
  on: false,
  enabled: false,
  picker: false,
  note,
  signIn,
});

/**
 * `push` is null while this device's state is still being read. `accounts` is false in a build with
 * no backend (`VITE_SUPABASE_URL` unset): such a device reads "signed-out" like any other, but
 * there is no account to be had, so offering the way to one would open an empty form.
 */
export const remindControl = (
  remind: number | undefined,
  push: PushState | null,
  upload: ReminderUpload,
  accounts = true,
): RemindControl => {
  if (push === null) return { on: false, enabled: false, picker: false, note: null, signIn: false };
  switch (push.kind) {
    case "ready": {
      const on = remind !== undefined;
      // a failed upload leaves the choice as the person made it, and says plainly that it is
      // stuck here; switching it off would lose their choice and claim something just as untrue
      return { on, enabled: true, picker: on, note: on && upload === "failed" ? "remindNotReaching" : null, signIn: false };
    }
    case "askable":
      // Nothing arrives until this device subscribes, so the switch reads off even when the block
      // carries a reminder from another device. The tap is what asks; it keeps the stored lead time.
      return { on: false, enabled: true, picker: false, note: null, signIn: false };
    case "signed-out":
      return blocked("remindNeedsAccount", accounts);
    case "denied":
      return blocked("remindDenied");
    case "needs-install":
      return blocked("remindNeedsInstall");
    case "unsupported":
      return blocked("remindUnsupported");
  }
};

/**
 * The bell on a block: shown only when a reminder is set, and dimmed whenever this device cannot
 * receive it. The bell is the only sign of a reminder visible without opening anything, so it must
 * not promise what the switch inside correctly refuses.
 */
export const remindBell = (remind: number | undefined, push: PushState | null): "on" | "dim" | null =>
  remind === undefined ? null : push?.kind === "ready" ? "on" : "dim";

/**
 * "Notifications are off for Rebalance in your phone's settings" is only true where there is a phone
 * to hold: the desktop popup and the phone sheet need different words for the same kind. Only this
 * one differs — `remindNeedsInstall` can arise nowhere but an iPhone.
 */
export const noteKey = (note: RemindNote, phone: boolean): RemindNote | "remindDeniedPhone" =>
  phone && note === "remindDenied" ? "remindDeniedPhone" : note;

/** Turning the switch on, with this device's side injected (the lane does the same with its own). */
export type TurnOnDeps = {
  /** askAndSubscribe: a tap, because a browser shows its prompt for nothing else */
  ask: () => Promise<PushState>;
  /** pushState: what this device says after an ask that threw, rather than a guess */
  read: () => Promise<PushState>;
};

/** `remind` is set only when the ask ends `ready`; `error` is handed back, never thrown. */
export type TurnOn = { push: PushState | null; remind?: number; error?: unknown };

export const turnOnRemind = async (remind: number | undefined, d: TurnOnDeps): Promise<TurnOn> => {
  let push: PushState | null;
  let error: unknown;
  try {
    push = await d.ask();
  } catch (e) {
    // Notification.requestPermission() sits outside askAndSubscribe's try/catch, so a rejection comes
    // out here. It must not become an unhandled rejection, and must not leave the switch reading on.
    error = e;
    push = await d.read().catch(() => null); // both gone: the state is unknown, which claims nothing
  }
  const out: TurnOn = push?.kind === "ready" ? { push, remind: remind ?? REMIND_DEFAULT } : { push };
  return error === undefined ? out : { ...out, error };
};

/** Settings → Data and account: one row for this device. "on" / "off" are its own two sentences. */
export type RemindDevice = { note: RemindNote | "on" | "off" | null; stop: boolean; signIn: boolean };

export const remindDevice = (push: PushState | null, upload: ReminderUpload, accounts = true): RemindDevice => {
  if (push === null) return { note: null, stop: false, signIn: false };
  if (push.kind === "ready")
    return { note: upload === "failed" ? "remindNotReaching" : "on", stop: true, signIn: false };
  if (push.kind === "askable") return { note: "off", stop: false, signIn: false };
  const { note, signIn } = remindControl(undefined, push, upload, accounts);
  return { note, stop: false, signIn };
};

/**
 * The minutes someone typed, held to the 0–1440 the data model keeps; null when the field holds no
 * number, so an empty field or a typo leaves the stored lead time alone instead of meaning "at the start".
 */
export const parseLead = (raw: string): number | null => {
  const text = raw.trim();
  if (text === "") return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  return Math.min(REMIND_MAX, Math.max(0, Math.round(n)));
};

/** A lead time that isn't one of the offered presets is a custom one: the minutes field shows it. */
export const isCustomLead = (mins: number): boolean => !REMIND_PRESETS.includes(mins);
