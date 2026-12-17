import type { WeekIndex } from "../lib/actions";
import type { Block, Category } from "../lib/model";
import { fmtLeft, isNowBlock, minutesLeft, nowPoint } from "../lib/now";
import { fmtTime } from "../lib/time";
import { withAlpha } from "../lib/gesture";
import { ink, S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";
import Bell from "./Bell";
import { nextFreeStart, type SlotTap } from "../lib/slotMenu";
import type { Bounds } from "../lib/placement";

type Props = {
  week: WeekIndex;
  day: number; // Mon = 0
  blocks: Block[];
  cats: Category[];
  now: Date;
  onTick: (id: string) => void;
  onOpen: (id: string) => void;
  /** Opens the add window at a start (the area menu, as a tap on empty time in the calendar does). Absent: no add button. */
  onAdd?: (tap: SlotTap) => void;
  bounds?: Bounds;
};

/**
 * The phone's day as a list (JP, 2026-12-16), behind Calendar | List: one row per block in time
 * order, with its time, name, range and tick. The block under way says how long it has left.
 * Tapping the name opens the block, as a tap on the calendar does.
 */
export default function DayList({
  week,
  day,
  blocks,
  cats,
  now,
  onTick,
  onOpen,
  onAdd,
  bounds,
}: Props) {
  const { m, lang } = useI18n();
  const rows = blocks
    .filter((b) => b.day === day)
    .sort((a, b) => a.start - b.start);
  const point = nowPoint(now);
  // the add button (JP, 2026-12-16): at the next free half hour, from now on today
  const from =
    week === 0 && day === point.day ? point.mins : (bounds?.[0] ?? 0);
  const addAt = onAdd ? nextFreeStart(blocks, day, from, bounds) : null;
  const add = onAdd && (
    <button
      type="button"
      disabled={addAt === null}
      onClick={(e) => {
        if (addAt === null) return;
        const r = e.currentTarget.getBoundingClientRect();
        onAdd({ day, start: addAt, x: r.left + r.width / 2, y: r.top });
      }}
      style={{
        ...S.dayListAdd,
        ...(addAt === null ? { opacity: 0.5, cursor: "default" } : {}),
      }}
    >
      {addAt === null ? (
        m.dayList.full
      ) : (
        <>
          <span aria-hidden="true">+</span>
          {m.dayList.add(fmtTime(addAt, lang))}
        </>
      )}
    </button>
  );
  if (rows.length === 0)
    return (
      <>
        <div style={{ ...S.dayList, ...S.dayListEmpty }}>{m.dayList.empty}</div>
        {add}
      </>
    );
  return (
    <>
      <ul style={S.dayList} aria-label={m.lib.days[day]}>
        {rows.map((b, i) => {
          const areas = b.catIds
            .map((id) => cats.find((c) => c.id === id))
            .filter((c): c is Category => !!c);
          const color = b.buffer ? "var(--c-line)" : (areas[0]?.color ?? ink);
          const name =
            b.label ||
            (b.buffer
              ? m.dayList.buffer
              : areas.map((a) => a.name).join(" + "));
          const range = `${fmtTime(b.start, lang)} – ${fmtTime(b.start + b.mins, lang)}`;
          const live = isNowBlock(b, week, point);
          return (
            <li
              key={b.id}
              style={{
                ...S.dayListRow,
                ...(i === 0 ? { borderTop: "none" } : {}),
                borderLeft: `5px solid ${color}`,
                ...(live
                  ? {
                      background: withAlpha(areas[0]?.color ?? "#2a2622", "14"),
                    }
                  : {}),
              }}
            >
              <span style={S.dayListTime}>{fmtTime(b.start, lang)}</span>
              <span style={S.dayListMain}>
                <button
                  type="button"
                  style={S.dayListName}
                  onClick={() => onOpen(b.id)}
                >
                  {name}
                </button>
                <span style={S.dayListMeta}>
                  {b.remind !== undefined && (
                    <span style={S.blockBell}>
                      <Bell size={12} title={m.remind.hasReminder} />
                    </span>
                  )}
                  {live
                    ? `${range} · ${m.dayList.now(fmtLeft(minutesLeft(b, point), m.lib))}`
                    : range}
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
      {add}
    </>
  );
}
