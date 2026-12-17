import { useId, useState } from "react";
import type { Block } from "../lib/model";
import { REMIND_PRESETS, remindLabel } from "../lib/remind";
import { isCustomLead, noteKey, parseLead, REMIND_DEFAULT, REMIND_MAX, remindControl, turnOnRemind } from "../lib/remindUi";
import { supabase } from "../sync/client";
import { askAndSubscribe, pushState } from "../sync/pushDevice";
import { useReminderUpload } from "../sync/reminderUpload";
import type { PushDevice } from "../sync/usePushState";
import type { CadenceActions } from "../state/useCadence";
import { ink, paper, S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";

type Props = {
  block: Block;
  actions: Pick<CadenceActions, "updateBlock">;
  /** this device's notification state, read once by App and shared with the bells on the grid */
  device: PushDevice;
  big?: boolean; // the phone sheet: 44px rows
  /** Settings → Sync → Sign in: the app's sign-in page, the only thing that helps with no account */
  onSignIn: () => void;
};

const off = (disabled: boolean) => (disabled ? { opacity: 0.5, cursor: "default" } : {});
const CUSTOM = "custom";

/**
 * "Remind me" on a block (JP, 2026-12-16): a switch, then at the start or a number of minutes
 * before. Shared by the desktop popup and the phone sheet, beside the block's tasks.
 *
 * The switch reads on only when this device can actually receive a reminder, so it never promises
 * silence as success; every other state says plainly what it is and what would help. Turning it on
 * is the tap that asks for permission and registers this device — a tap, because that is the only
 * thing a browser will show its prompt for, and because this device may hold a subscription that
 * belongs to another account, which only asking again repairs. The decision itself is
 * `turnOnRemind`, in src/lib, where it is tested.
 */
export default function BlockRemind({ block: p, actions, device, big, onSignIn }: Props) {
  const { m } = useI18n();
  const upload = useReminderUpload();
  const [busy, setBusy] = useState(false);
  // the minutes field: whether the person asked for one, and what it shows while it is typed in
  const [custom, setCustom] = useState(false);
  const [typed, setTyped] = useState(() => String(p.remind ?? REMIND_DEFAULT));
  const noteId = useId();

  // supabase, not sync.configured: a build with no backend has no sign-in page worth opening
  const ui = remindControl(p.remind, device.push, upload, supabase !== null);
  // a lead time that is not one of the presets has to show in the field, asked for or not
  const showCustom = p.remind !== undefined && (custom || isCustomLead(p.remind));

  const turnOn = async () => {
    setBusy(true);
    const r = await turnOnRemind(p.remind, { ask: askAndSubscribe, read: pushState });
    if (r.error) console.warn("reminders could not be turned on", r.error);
    setBusy(false);
    device.setPush(r.push);
    if (r.remind === undefined) return;
    actions.updateBlock(p.id, { remind: r.remind });
    // the picker opens on what was just stored, never on what an earlier turn of the switch left
    setCustom(false);
    setTyped(String(r.remind));
  };

  const setLead = (mins: number) => actions.updateBlock(p.id, { remind: mins });
  const disabled = !ui.enabled || busy;
  // aria-disabled, not disabled: a disabled button leaves the tab order, taking the sentence that
  // explains why it is unavailable out of a keyboard user's reach
  const note = ui.note && m.editor[noteKey(ui.note, !!big)];
  const noteStyle = big ? { ...S.tplEmpty, fontSize: 13, marginTop: 6 } : { ...S.tplEmpty, marginTop: 3 };

  return (
    <div style={big ? undefined : S.editTasks}>
      <div style={{ ...(big ? S.sheetChips : S.chipRow), alignItems: "center" }}>
        <button
          type="button"
          aria-pressed={ui.on}
          aria-disabled={disabled}
          aria-describedby={note ? noteId : undefined}
          onClick={() => {
            if (disabled) return;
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
              // every whole minute is stored, so every whole minute is valid: a step of 5 would have
              // the browser call 7 invalid while parseLead accepts it
              step={1}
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
        <div id={noteId} style={noteStyle}>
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
