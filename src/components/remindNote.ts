import type { Messages } from "../i18n/en";
import type { Lang } from "../lib/words";
import type { Block, Category } from "../lib/model";
import type { Note } from "../state/remindPrefs";
import { fmtTime } from "../lib/time";

/** A reminder's words, as on the wireframe's lock screen: "People starts in 10 minutes" / "7pm to 8:30pm". */
export function remindNote(b: Block, remind: number, cats: readonly Category[], m: Messages, lang: Lang, id: string): Note {
  const names = b.buffer ? [m.lib.panel.buffer] : b.catIds.map((c) => cats.find((x) => x.id === c)?.name).filter(Boolean);
  const who = b.label.trim() || names.join(" + ") || "?";
  return {
    id,
    title: remind === 0 ? m.remind.startsNow(who) : m.remind.startsIn(who, m.remind.lead(remind)),
    body: m.remind.span(fmtTime(b.start, lang), fmtTime(b.start + b.mins, lang)),
  };
}
