import { useEffect, useState } from "react";
import { onNote, type Note } from "../state/remindPrefs";
import { S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";

/**
 * Reminders shown inside the app (the test version's stand-in for a phone's notification), drawn
 * like the wireframe's lock-screen note. Each one stays 12 seconds, or until tapped away.
 */
export default function RemindNotes() {
  const { m } = useI18n();
  const [notes, setNotes] = useState<Note[]>([]);
  useEffect(
    () =>
      onNote((n) => {
        setNotes((list) => [...list.filter((x) => x.id !== n.id), n]);
        window.setTimeout(() => setNotes((list) => list.filter((x) => x.id !== n.id)), 12000);
      }),
    [],
  );
  if (!notes.length) return null;
  return (
    <div style={S.noteStack} role="status" aria-live="polite">
      {notes.map((n) => (
        <button
          key={n.id}
          type="button"
          aria-label={`${n.title}. ${n.body}. ${m.remind.dismiss}`}
          onClick={() => setNotes((list) => list.filter((x) => x.id !== n.id))}
          style={S.note}
        >
          <span style={S.noteIcon} aria-hidden="true">
            R
          </span>
          <span style={S.noteText}>
            <span style={S.noteMeta}>
              <span>Rebalance</span>
              <span>{m.remind.now}</span>
            </span>
            <span style={S.noteTitle}>{n.title}</span>
            <span style={S.noteBody}>{n.body}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
