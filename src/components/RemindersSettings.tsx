import { useState } from "react";
import type { CadenceData } from "../lib/model";
import { remindersThisWeek, upcomingReminders } from "../lib/remind";
import { askBrowser, showNote, useRemindDevice, writeRemindDevice } from "../state/remindPrefs";
import { ink, S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";
import Bell from "./Bell";
import { remindNote } from "./remindNote";

/**
 * Settings → Reminders (wireframe "Settings, signed in"): whether this device gets reminders.
 * Off here stops notes on this device only; the blocks keep their setting. The test version adds
 * "Send a test reminder", which shows the next reminder (or a sample) a few seconds later.
 */
export default function RemindersSettings({ data }: { data: CadenceData }) {
  const { m, lang } = useI18n();
  const r = m.remind;
  const device = useRemindDevice();
  const [sent, setSent] = useState(false);
  const on = device === "on";
  const hint = device === "on" ? r.deviceOn(remindersThisWeek(data.weeks, new Date())) : device === "off" ? r.deviceOffHint : r.deviceUnset;
  const sendTest = () => {
    const next = upcomingReminders(data.weeks, new Date())[0];
    const first = data.weeks[0].find((b) => !b.buffer) ?? data.weeks[1].find((b) => !b.buffer);
    const note = next
      ? remindNote(next.block, next.block.remind ?? 0, data.cats, m, lang, `test-${Date.now()}`)
      : first
        ? remindNote(first, 15, data.cats, m, lang, `test-${Date.now()}`)
        : { id: `test-${Date.now()}`, title: r.title, body: r.testNote };
    setSent(true);
    window.setTimeout(() => {
      showNote(note);
      setSent(false);
    }, 3000);
  };
  return (
    <>
      <div style={S.setCard}>
        <div style={S.setRow}>
          <span style={{ ...S.setLabel, display: "flex", gap: 10, alignItems: "center" }}>
            <Bell />
            <span>
              <span id="remind-device">{r.device}</span>
              <span style={S.setHint}>{hint}</span>
            </span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-labelledby="remind-device"
            onClick={() => {
              writeRemindDevice(on ? "off" : "on");
              if (!on) void askBrowser();
            }}
            style={{ ...S.switchTrack, background: on ? ink : "var(--c-line)" }}
          >
            <span style={{ ...S.switchKnob, ...(on ? { left: "auto", right: 3 } : {}) }} />
          </button>
        </div>
        <button type="button" style={S.setRowBtn} onClick={sendTest} disabled={sent}>
          <span style={S.setLabel}>
            {r.test}
            {sent && <span style={S.setHint}>{r.testSent}</span>}
          </span>
        </button>
      </div>
      <p style={S.setFoot}>{r.testWhere}</p>
    </>
  );
}
