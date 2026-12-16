import type { WeekSoFar } from "../lib/weekSoFar";
import { S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";

/**
 * Above the grid (JP, 2026-12-16): how balanced this week is so far, as "3 of 4 areas on track
 * so far" with a dot per area, filled in its colour when on track. It starts fresh every Monday,
 * and when no area is on track it says how much week is left instead of showing a 0. The
 * season's balanced weeks moved to Stats.
 */
export default function ThisWeekCard({ soFar, footnote }: { soFar: WeekSoFar; footnote?: string }) {
  const { m } = useI18n();
  const w = m.soFar;
  const none = soFar.total > 0 && soFar.onTrack === 0;
  return (
    <div style={{ ...S.seasonCard, ...S.seasonCardCompact }}>
      {!none && soFar.total > 0 && <div style={{ ...S.seasonNum, ...S.seasonNumCompact }}>{soFar.onTrack}</div>}
      <div>
        <div style={S.seasonLabel}>
          {soFar.total === 0 ? w.noAreas : none ? w.stillTime : w.label(soFar.onTrack, soFar.total)}
        </div>
        {none && <div style={{ ...S.seasonLegend, marginTop: 2 }}>{w.daysLeft(soFar.daysLeft)}</div>}
        {soFar.total > 0 && (
          <div style={S.paceDots} role="list" aria-label={w.dots}>
            {soFar.areas.map((a) => {
              const label = `${a.name}: ${a.onTrack ? w.onTrack : w.catchUp}`;
              return (
                <span
                  key={a.id}
                  role="listitem"
                  aria-label={label}
                  title={label}
                  style={{ ...S.paceDot, ...(a.onTrack ? { background: a.color } : S.paceDotOpen) }}
                />
              );
            })}
          </div>
        )}
        {footnote && <div style={{ ...S.seasonLegend, marginTop: 2 }}>{footnote}</div>}
      </div>
    </div>
  );
}
