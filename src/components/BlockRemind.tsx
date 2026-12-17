import { useEffect, useRef, useState } from "react";
import type { Block } from "../lib/model";
import { REMIND_PRESETS, remindLabel } from "../lib/remind";
import { isCustomLead, parseLead, REMIND_DEFAULT, REMIND_MAX, remindControl } from "../lib/remindUi";
import { askAndSubscribe, pushState, type PushState } from "../sync/pushDevice";
import { useReminderUpload } from "../sync/reminderUpload";
import type { CadenceActions } from "../state/useCadence";
import { ink, paper, S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";

type Props = {
  block: Block;
  actions: Pick<CadenceActions, "updateBlock">;
  big?: boolean; // the phone sheet: 44px rows
  /** Settings → Sync → Sign in: the app's sign-in page, the only thing that helps with no account */
  onSignIn: () => void;
};

const off = (disabled: boolean) => (disabled ? { opacity: 0.5, cursor: "default" } : {});
const CUSTOM = "custom";

// pushState() answers for itself and does not throw; a rejection all the same must not go unhandled,
// and leaves the state unknown — a disabled switch that claims nothing — rather than a guess.
const WARN = "could not read this device's notification state";

/**
 * "Remind me" on a block (JP, 2026-12-16): a switch, then at the start or a number of minutes
 * before. Shared by the desktop popup and the phone sheet, beside the block's tasks.
 *
 * The switch reads on only when this device can actually receive a reminder, so it never promises
 * silence as success; every other state says plainly what it is and what would help. Turning it on
 * is the tap that asks for permission and registers this device — a tap, because that is the only
 * thing a browser will show its prompt for, and because this device may hold a subscription that
 * belongs to another account, which only asking again repairs.
 */
export default function BlockRemind({ block: p, actions, big, onSignIn }: Props) {
  const { m } = useI18n();
  const upload = useReminderUpload();
  const [push, setPush] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  // the minutes field: whether the person asked for one, and what it shows while it is typed in
  const [custom, setCustom] = useState(false);
  const [typed, setTyped] = useState(() => String(p.remind ?? REMIND_DEFAULT));
  // read once when the row opens; the tap below is the only thing that changes it. The flag is
  // armed here, not at the first render: a remount (React's strict mode does one) must read again.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void pushState()
      .then((s) => {
        if (alive.current) setPush(s);
      })
      .catch((e) => console.warn(WARN, e));
    return () => {
      alive.current = false;
    };
  }, []);

  const ui = remindControl(p.remind, push, upload);
  // a lead time that is not one of the presets has to show in the field, asked for or not
  const showCustom = p.remind !== undefined && (custom || isCustomLead(p.remind));

  const turnOn = async () => {
    setBusy(true);
    let next: PushState | null;
    try {
      next = await askAndSubscribe();
    } catch (e) {
      // Notification.requestPermission() can reject; it must not surface as an unhandled rejection,
      // and the switch must not be left reading on. Ask this device again instead of guessing.
      console.warn("reminders could not be turned on", e);
      next = await pushState().catch((err) => (console.warn(WARN, err), null));
    }
    if (!alive.current) return;
    setBusy(false);
    setPush(next);
    if (next?.kind !== "ready") return;
    // a lead time this block already carries is kept: it was chosen on a device that could receive
    const mins = p.remind ?? REMIND_DEFAULT;
    actions.updateBlock(p.id, { remind: mins });
    // the picker opens on what was just stored, never on what an earlier turn of the switch left
    setCustom(false);
    setTyped(String(mins));
  };

  const setLead = (mins: number) => actions.updateBlock(p.id, { remind: mins });
  const disabled = !ui.enabled || busy;
  const note = ui.note && m.editor[ui.note];
  const noteStyle = big ? { ...S.tplEmpty, fontSize: 13, marginTop: 6 } : { ...S.tplEmpty, marginTop: 3 };

  return (
    <div style={big ? undefined : S.editTasks}>
      <div style={{ ...(big ? S.sheetChips : S.chipRow), alignItems: "center" }}>
        <button
          type="button"
          aria-pressed={ui.on}
          disabled={disabled}
          onClick={() => {
            if (ui.on) actions.updateBlock(p.id, { remind: undefined });
            else void turnOn();
          }}
          style={{
            ...(big ? S.sheetChip : S.chip),
            borderColor: ink,
            background: ui.on ? ink : "transparent",
            color: ui.on ? paper : ink,
            ...off(disabled),
          }}
        >
          {m.editor.remind}
          {ui.on && <span aria-hidden="true"> ✓</span>}
        </button>
        {ui.picker && (
          <select
            aria-label={m.editor.remindWhen}
            value={showCustom ? CUSTOM : String(p.remind)}
            onChange={(e) => {
              if (e.target.value === CUSTOM) {
                // the field opens on the lead time already stored, so nothing changes until it is typed in
                setTyped(String(p.remind ?? REMIND_DEFAULT));
                setCustom(true);
                return;
              }
              setCustom(false);
              setLead(Number(e.target.value));
            }}
            style={big ? S.setSelect : { ...S.catNum, width: "auto" }}
          >
            {REMIND_PRESETS.map((mins) => (
              <option key={mins} value={String(mins)}>
                {remindLabel(mins, m.lib)}
              </option>
            ))}
            <option value={CUSTOM}>{m.editor.remindCustom}</option>
          </select>
        )}
        {ui.picker && showCustom && (
          <>
            <input
              type="number"
              min={0}
              max={REMIND_MAX}
              step={5}
              inputMode="numeric"
              aria-label={m.editor.remindMinutes}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                const mins = parseLead(e.target.value);
                if (mins !== null) setLead(mins);
              }}
              // an empty field or a typo stored nothing: show the lead time that is still in force
              onBlur={() => setTyped(String(p.remind ?? REMIND_DEFAULT))}
              style={big ? { ...S.catNum, width: 84, minHeight: 44, fontSize: 16 } : S.catNum}
            />
            <span aria-hidden="true" style={big ? S.setValue : S.editTaskWhere}>
              {m.editor.remindMinutes}
            </span>
          </>
        )}
      </div>
      {note && (
        <div style={noteStyle}>
          {note}{" "}
          {ui.signIn && (
            <button type="button" style={S.textLink} onClick={onSignIn}>
              {m.editor.remindSignIn}
            </button>
          )}
        </div>
      )}
      {/* sync says a free account's weeks stay on this device, and they do; a reminder is not a week */}
      {ui.enabled && <div style={noteStyle}>{m.editor.remindLeaves}</div>}
    </div>
  );
}
