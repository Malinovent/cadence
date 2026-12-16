import { useState } from "react";
import type { CadenceData } from "../lib/model";
import { S } from "../styles";
import { useI18n } from "../i18n/I18nProvider";
import { StarterWeeks } from "./WeekFooter";

type Props = {
  data: CadenceData;
  /** this week's dates, "Dec 14 to 20" */
  thisRange: string;
  onCopy: () => void;
  onStarter: (id: string) => void; // opens that starter's preview; nothing changes until it's used
  onBlank: () => void;
};

/**
 * Next week starts with a choice (JP, 2026-12-16), in place of Roll forward: copy this week,
 * start from a starter week, or start blank. Nothing changes until one is picked.
 */
export default function NextWeekStart({ data, thisRange, onCopy, onStarter, onBlank }: Props) {
  const { m } = useI18n();
  const t = m.week.nextEmpty;
  const [choosing, setChoosing] = useState(false);
  const canCopy = data.weeks[0].length > 0;
  const row = (name: string, blurb: string, btn: string, onClick: () => void, disabled = false) => (
    <div style={S.nextEmptyRow}>
      <span style={S.nextEmptyText}>
        <span style={S.nextEmptyName}>{name}</span>
        <span style={S.nextEmptyBlurb}>{blurb}</span>
      </span>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        style={{ ...S.nextEmptyBtn, ...(disabled ? { opacity: 0.4, cursor: "not-allowed" } : {}) }}
      >
        {btn}
      </button>
    </div>
  );
  return (
    <section style={S.nextEmpty} aria-labelledby="next-empty-title">
      <h3 id="next-empty-title" style={S.nextEmptyTitle}>
        {t.title}
      </h3>
      <p style={S.nextEmptyBody}>{t.body}</p>
      {row(t.copy, canCopy ? t.copyBlurb(thisRange) : t.copyNone, t.copyBtn, onCopy, !canCopy)}
      {row(t.starter, t.starterBlurb, t.starterBtn, () => setChoosing((c) => !c))}
      {choosing && <StarterWeeks data={data} week={1} onApply={onStarter} />}
      {row(t.blank, t.blankBlurb, t.blankBtn, onBlank)}
    </section>
  );
}
