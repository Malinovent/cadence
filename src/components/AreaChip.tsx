import type React from "react";
import type { Interaction } from "../interaction/useInteraction";
import { AreaIconView } from "./AreaIconView";
import { withAlpha } from "../lib/gesture";
import type { PanelArea } from "../lib/panel";
import { fmtDur } from "../lib/time";
import { areaText, textOnFill } from "../lib/areaInk";
import { S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";

// hover / press / hold-progress colours for the tray item CSS (styles.ts FONT_IMPORT)
const trayVars = (color: string) =>
  ({
    "--cadence-hover": withAlpha(color, "1a"),
    "--cadence-press": withAlpha(color, "26"),
    "--cadence-hold": withAlpha(color, "40"),
  }) as React.CSSProperties;

type Props = {
  area: PanelArea;
  interaction: Interaction;
  armed: boolean;
  onArm: (catId: string | null) => void;
};

/** The drag handle for an area (or the buffer): drag it into the grid, or tap it then tap a slot. */
export default function AreaChip({ area: a, interaction, armed, onArm }: Props) {
  const { engine, state } = interaction;
  const { m, lang } = useI18n();
  const press = state.press;
  const pressed = press?.source.kind === "tray" && press.source.catId === a.id;
  return (
    <div
      className="cadence-src cadence-tray-item"
      data-coach={`area-${a.id}`}
      data-press={pressed ? "" : undefined}
      data-holding={pressed && press.hold ? "" : undefined}
      data-armed={armed ? "" : undefined}
      // keyboard (a11y, 2026-11-20): the chip is a toggle button — Enter/Space arms tap-to-place
      // exactly like a tap, and again disarms; it stays a div so the drag engine's pointerdown
      // and hold feedback keep working untouched
      tabIndex={0}
      role="button"
      aria-pressed={armed}
      aria-label={m.a11y.areaChip(a.name, fmtDur(a.mins, lang))}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onArm(armed ? null : a.id);
        }
      }}
      onPointerDown={(e) => engine.pressSource(e, e.currentTarget, { kind: "tray", catId: a.id }, { hold: true })}
      // a tap (no drag) arms tap-to-place; tapping the armed item again disarms
      onClick={() => onArm(armed ? null : a.id)}
      onContextMenu={(e) => {
        if (engine.blocksContextMenu()) e.preventDefault();
      }}
      style={{
        ...S.trayBlock,
        border: `1.5px solid ${a.color}`,
        borderLeft: `5px solid ${a.color}`,
        color: armed ? textOnFill(a.color) : areaText(a.color),
        ...(armed ? { background: a.color } : null),
        ...trayVars(a.color),
      }}
    >
      <span className="cadence-hold-fill" aria-hidden="true" />
      <span style={{ ...S.trayName, display: "inline-flex", alignItems: "center", gap: 6 }}>
        <AreaIconView icon={a.icon} size={15} />
        {a.name}
      </span>
      <span style={{ ...S.trayMins, color: armed ? textOnFill(a.color) : areaText(a.color) }}>{fmtDur(a.mins, lang)}</span>
    </div>
  );
}
