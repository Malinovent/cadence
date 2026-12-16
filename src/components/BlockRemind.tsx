import { useState } from "react";
import type { Block } from "../lib/model";
import { DEFAULT_REMIND, REMIND_PRESETS, clampRemind } from "../lib/remind";
import { askBrowser, useRemindDevice, writeRemindDevice } from "../state/remindPrefs";
import { ink, paper, S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";
import Bell from "./Bell";
import RemindAsk from "./RemindAsk";

/**
 * "Remind me" in a block's editor (JP, 2026-12-16; wireframe "Remind me: every state"): a switch,
 * off on every new block. On, it shows the timing: At start, 5, 10, 15, 30 min, 1 hour or Other
 * (minutes typed, up to a day). The first time on a device, it explains before anything is asked.
 */
export default function BlockRemind({
  block: p,
  onChange,
  big = false,
}: {
  block: Block;
  onChange: (remind: number | undefined) => void;
  big?: boolean;
}) {
  const { m } = useI18n();
  const r = m.remind;
  const device = useRemindDevice();
  const [asking, setAsking] = useState(false);
  const on = p.remind !== undefined;
  const [other, setOther] = useState(on && !REMIND_PRESETS.includes(p.remind!));
  const turnOn = () => {
    if (device === null) setAsking(true);
    else onChange(DEFAULT_REMIND);
  };
  const label = (n: number) => (n === 0 ? r.atStart : n === 60 ? r.hour : r.min(n));
  return (
    <div style={{ ...S.remindBox, ...(big ? S.remindBoxBig : {}) }}>
      <div style={S.remindHead}>
        <Bell />
        <span id={`remind-${p.id}`} style={S.remindTitle}>
          {r.title}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`remind-${p.id}`}
          onClick={() => (on ? (onChange(undefined), setOther(false)) : turnOn())}
          style={{ ...S.switchTrack, background: on ? ink : "var(--c-line)" }}
        >
          <span style={{ ...S.switchKnob, ...(on ? { left: "auto", right: 3 } : {}) }} />
        </button>
      </div>
      {!on && <span style={S.remindHint}>{r.hint}</span>}
      {on && (
        <div role="group" aria-label={r.chips} style={S.remindChips}>
          {REMIND_PRESETS.map((n) => {
            const sel = !other && p.remind === n;
            return (
              <button
                key={n}
                type="button"
                aria-pressed={sel}
                onClick={() => {
                  setOther(false);
                  onChange(n);
                }}
                style={{ ...S.remindChip, ...(sel ? { background: ink, color: paper, borderColor: ink } : {}) }}
              >
                {label(n)}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={other}
            onClick={() => setOther(true)}
            style={{ ...S.remindChip, ...(other ? { background: ink, color: paper, borderColor: ink } : {}) }}
          >
            {r.other}
          </button>
        </div>
      )}
      {on && other && (
        <label style={S.remindOther}>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={1440}
            defaultValue={p.remind}
            onChange={(e) => e.target.value !== "" && onChange(clampRemind(Number(e.target.value)))}
            style={S.remindOtherInput}
          />
          {r.minutesBefore}
        </label>
      )}
      {on && device === "off" && <span style={S.remindHint}>{r.deviceOff}</span>}
      {asking && (
        <RemindAsk
          onContinue={() => {
            setAsking(false);
            writeRemindDevice("on");
            onChange(DEFAULT_REMIND);
            void askBrowser();
          }}
          onNotNow={() => setAsking(false)}
        />
      )}
    </div>
  );
}
