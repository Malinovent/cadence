import { useState } from "react";
import { leansToward, type WeekSoFar } from "../lib/weekSoFar";
import { fmtDur } from "../lib/time";
import { S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";

/**
 * Above the grid: how balanced this week is so far, as one meter from "Leaning" to "Balanced"
 * with a plain line ("Mostly balanced so far, Work is running high"). JP, 2026-12-16 23:17:
 * "3 of 4 areas on track" was hard to read. Tapping the card lists what pulls the week off.
 * It starts fresh every Monday and never shows a count or a score, so a slow start reads as
 * time left, not as failure. The season's balanced weeks live in Stats.
 */
export default function ThisWeekCard({ soFar, footnote }: { soFar: WeekSoFar; footnote?: string }) {
  const { m, lang } = useI18n();
  const w = m.soFar;
  const [open, setOpen] = useState(false);
  if (soFar.total === 0) {
    return (
      <div style={{ ...S.seasonCard, ...S.seasonCardCompact }}>
        <div style={S.seasonLabel}>{w.noAreas}</div>
      </div>
    );
  }
  const toward = leansToward(soFar);
  const worst = soFar.worst;
  const headline =
    soFar.mood === "balanced"
      ? w.balanced
      : soFar.mood === "mostly" && worst
        ? worst.lean === "over"
          ? w.mostlyHigh(worst.name)
          : w.mostlyLow(worst.name)
        : toward
          ? w.leaning(toward.name)
          : w.stillTime;
  const pct = Math.round(Math.min(1, Math.max(0, soFar.score)) * 100);
  return (
    <button
      type="button"
      onClick={() => setOpen((o) => !o)}
      aria-expanded={open}
      style={{ ...S.seasonCard, ...S.seasonCardCompact, ...S.meterCard }}
    >
      <div style={S.meterBody}>
        <div style={S.seasonLabel}>{headline}</div>
        <div
          role="meter"
          aria-label={w.meter}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={headline}
          style={S.meterTrack}
        >
          <span style={{ ...S.meterFill, width: `${pct}%` }} />
          <span style={{ ...S.meterMark, left: `${pct}%` }} />
        </div>
        <div style={S.meterEnds} aria-hidden="true">
          <span>{w.leanEnd}</span>
          <span>{w.balancedEnd}</span>
        </div>
        {soFar.mood !== "balanced" && <div style={{ ...S.seasonLegend, marginTop: 2 }}>{w.daysLeft(soFar.daysLeft)}</div>}
        {open && (
          <ul style={S.meterList}>
            {soFar.mood === "balanced" ? (
              <li>{w.allFine}</li>
            ) : (
              soFar.areas.map((a) => (
                <li key={a.id} style={S.meterRow}>
                  <span style={{ ...S.paceDot, background: a.color }} aria-hidden="true" />
                  <span>
                    {a.name}:{" "}
                    {a.lean === "over" ? w.over(fmtDur(a.by, lang)) : a.lean === "under" ? w.under(fmtDur(a.by, lang)) : w.fine}
                  </span>
                </li>
              ))
            )}
          </ul>
        )}
        {footnote && <div style={{ ...S.seasonLegend, marginTop: 2 }}>{footnote}</div>}
        <div style={{ ...S.seasonLegend, marginTop: 4, textDecoration: "underline" }}>{open ? w.hide : w.show}</div>
      </div>
    </button>
  );
}
