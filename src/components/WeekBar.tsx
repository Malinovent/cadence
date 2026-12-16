import type { WeekSoFar } from "../lib/weekSoFar";
import { S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";
import ThisWeekCard from "./ThisWeekCard";

type Props = {
  /** "This week", "Next week", "Last week"... and its dates, "Dec 14 to 20" */
  name: string;
  range: string;
  /** a week further back or further ahead, if there is one */
  onBack: (() => void) | null;
  onAhead: (() => void) | null;
  /** shown on any week but this one */
  onThisWeek: (() => void) | null;
  soFar: WeekSoFar;
  footnote: string;
  /** desktop with the panel hidden: a way back to it */
  onShowPanel: (() => void) | null;
};

/**
 * Above the grid: the week shown, with its dates and arrows to go back or ahead (JP, 2026-12-16:
 * in place of the Week 1 and Week 2 switch), then how balanced this week is so far.
 */
export default function WeekBar({ name, range, onBack, onAhead, onThisWeek, soFar, footnote, onShowPanel }: Props) {
  const { m } = useI18n();
  const arrow = (label: string, glyph: string, onClick: (() => void) | null) => (
    <button
      type="button"
      aria-label={label}
      onClick={onClick ?? undefined}
      disabled={!onClick}
      style={{ ...S.weekNavArrow, ...(onClick ? {} : S.weekNavArrowOff) }}
    >
      {glyph}
    </button>
  );
  return (
    <div style={S.weekBar}>
      <div style={S.weekBarLeft}>
        {onShowPanel && (
          <button type="button" onClick={onShowPanel} style={S.showPanelBtn} aria-expanded={false}>
            {m.week.showPanel}
          </button>
        )}
        <div style={S.weekNav}>
          {arrow(m.week.prev, "‹", onBack)}
          <div style={S.weekNavText} aria-live="polite">
            <h2 style={S.weekName}>{name}</h2>
            <span style={S.weekRange}>{range}</span>
          </div>
          {arrow(m.week.next, "›", onAhead)}
        </div>
        {onThisWeek && (
          <button type="button" onClick={onThisWeek} style={S.backToWeek}>
            {m.week.backToThis}
          </button>
        )}
      </div>
      <div style={S.weekBarCard}>
        <ThisWeekCard soFar={soFar} footnote={footnote} />
      </div>
    </div>
  );
}
