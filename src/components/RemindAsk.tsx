import { useEffect, useRef } from "react";
import { S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";
import Bell from "./Bell";

/**
 * Before the browser's own prompt (wireframe "First reminder: permission ask"): what a reminder
 * is, and that the phone asks next. Shown once per device, the first time a block's "Remind me"
 * is turned on. The test version adds a line saying notes stay inside the app.
 */
export default function RemindAsk({ onContinue, onNotNow }: { onContinue: () => void; onNotNow: () => void }) {
  const { m } = useI18n();
  const r = m.remind;
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    go.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onNotNow();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onNotNow]);
  return (
    <div style={S.remindScrim} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <section role="dialog" aria-modal="true" aria-labelledby="remind-ask-title" style={S.remindAsk}>
        <span style={S.remindAskIcon}>
          <Bell size={22} />
        </span>
        <h2 id="remind-ask-title" style={S.remindAskTitle}>
          {r.askTitle}
        </h2>
        <p style={S.remindAskBody}>{r.askBody}</p>
        <p style={S.remindAskSmall}>{r.askServer}</p>
        <p style={S.remindAskSmall}>{r.askNext}</p>
        <p style={{ ...S.remindAskSmall, fontStyle: "italic" }}>{r.askTest}</p>
        <button ref={go} type="button" onClick={onContinue} style={S.remindAskGo}>
          {r.askContinue}
        </button>
        <button type="button" onClick={onNotNow} style={S.remindAskLater}>
          {r.askNotNow}
        </button>
      </section>
    </div>
  );
}
