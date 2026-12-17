import { useEffect, useRef } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dayKey } from "../lib/balancedWeeks";
import type { LibWords } from "../lib/words";
import type { CadenceStore } from "../state/store";
import { supabase } from "./client";
import { createReminderLane, type ReminderLane } from "./reminders";

// Keeps this device's reminders up to date on the server: one lane per mount, not behind Pro.
// `now` is useNow()'s minute tick; when its day changes, week 0 is a different week, so upload again.
export function useReminders(store: CadenceStore, now: Date, words: LibWords, client: SupabaseClient | null = supabase): void {
  const laneRef = useRef<ReminderLane | null>(null);
  const wordsRef = useRef(words);
  useEffect(() => {
    wordsRef.current = words;
  });

  useEffect(() => {
    if (!client) return;
    const lane = createReminderLane({ store, client, now: () => new Date(), words: () => wordsRef.current });
    laneRef.current = lane;
    lane.start();
    return () => {
      lane.stop();
      if (laneRef.current === lane) laneRef.current = null;
    };
  }, [client, store]);

  const day = dayKey(now);
  const seen = useRef(day);
  useEffect(() => {
    if (seen.current === day) return;
    seen.current = day;
    laneRef.current?.refresh();
  }, [day]);

  // the titles and bodies already on the server are in the old language: send them again
  const shownWords = useRef(words);
  useEffect(() => {
    if (shownWords.current === words) return;
    shownWords.current = words;
    laneRef.current?.refresh();
  }, [words]);
}

