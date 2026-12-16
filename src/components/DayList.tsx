import type { WeekIndex } from "../lib/actions";
import type { Block, Category } from "../lib/model";
import { fmtLeft, isNowBlock, minutesLeft, nowPoint } from "../lib/now";
import { fmtTime } from "../lib/time";
import { withAlpha } from "../lib/gesture";
import { ink, S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";
import Bell from "./Bell";

type Props = {
  week: WeekIndex;
  day: number; // Mon = 0
  blocks: Block[];
  cats: Category[];
  now: Date;
  onTick: (id: string) => void;
  onOpen: (id: string) => void;
};

/**
 * The phone's day as a list (JP, 2026-12-16), behind Calendar | List: one row per block in time
 * order, with its time, name, range and tick. The block under way says how long it has left.
 * Tapping the name opens the block, as a tap on the calendar does.
 */
export default function DayList({ week, day, blocks, cats, now, onTick, onOpen }: Props) {
  const { m, lang } = useI18n();
  const rows = blocks.filter((b) => b.day === day).sort((a, b) => a.start - b.start);
  const point = nowPoint(now);
  if (rows.length === 0) return <div style={{ ...S.dayList, ...S.dayListEmpty }}>{m.dayList.empty}</div>;
  return (
    <ul style={S.dayList} aria-label={m.lib.days[day]}>
      {rows.map((b, i) => {
        const areas = b.catIds.map((id) => cats.find((c) => c.id === id)).filter((c): c is Category => !!c);
        const color = b.buffer ? "var(--c-line)" : (areas[0]?.color ?? ink);
        const name = b.label || (b.buffer ? m.dayList.buffer : areas.map((a) => a.name).join(" + "));
        const range = `${fmtTime(b.start, lang)} – ${fmtTime(b.start + b.mins, lang)}`;
        const live = isNowBlock(b, week, point);
        return (
          <li
            key={b.id}
            style={{
              ...S.dayListRow,
              ...(i === 0 ? { borderTop: "none" } : {}),
              borderLeft: `5px solid ${color}`,
              ...(live ? { background: withAlpha(areas[0]?.color ?? "#2a2622", "14") } : {}),
            }}
          >
            <span style={S.dayListTime}>{fmtTime(b.start, lang)}</span>
            <span style={S.dayListMain}>
              <button type="button" style={S.dayListName} onClick={() => onOpen(b.id)}>
                {name}
              </button>
              <span style={S.dayListMeta}>
                {b.remind !== undefined && (
                  <span style={S.blockBell}>
                    <Bell size={12} title={m.remind.hasReminder} />
                  </span>
                )}
                {live ? `${range} · ${m.dayList.now(fmtLeft(minutesLeft(b, point), m.lib))}` : range}
              </span>
            </span>
            {!b.buffer && (
              <button
                type="button"
                aria-pressed={b.done}
                aria-label={name}
                onClick={() => onTick(b.id)}
                style={{
                  ...S.dayListTick,
                  border: `1.5px solid ${color}`,
                  background: b.done ? withAlpha(color, "55") : "transparent",
                  color: ink,
                }}
              >
                {b.done ? "✓" : ""}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
