import { useEffect, useRef } from "react";
import type { Category, Weeks } from "../lib/model";
import { dueBetween } from "../lib/remind";
import { markFired, readRemindDevice, showNote } from "./remindPrefs";
import { remindNote } from "../components/remindNote";
import type { Messages } from "../i18n/en";
import type { Lang } from "../lib/words";

/**
 * TEST VERSION of sending reminders: while the app is open, a check every 15 seconds shows the
 * notes whose time came since the last check (once each, and only when this device takes
 * reminders). The real app sends them from a server, so they reach a locked phone.
 */
export function useReminderClock(weeks: Weeks, cats: readonly Category[], m: Messages, lang: Lang): void {
  const latest = useRef({ weeks, cats, m, lang });
  latest.current = { weeks, cats, m, lang };
  useEffect(() => {
    let since = new Date();
    const tick = () => {
      const now = new Date();
      const { weeks: w, cats: c, m: words, lang: l } = latest.current;
      if (readRemindDevice() === "on")
        for (const d of dueBetween(w, since, now)) {
          const key = `${d.block.id}@${d.at}`;
          if (markFired(key)) showNote(remindNote(d.block, d.block.remind ?? 0, c, words, l, key));
        }
      since = now;
    };
    const id = window.setInterval(tick, 15000);
    return () => window.clearInterval(id);
  }, []);
}
