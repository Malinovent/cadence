// Keyboard & screen readers (a11y, 2026-11-20): the one-line accessible name of a placed block,
// "Rest, Mon · 9am–10am, done". Pieces reused: the area names from cats (the buffer from
// w.panel.buffer), the day and time exactly as the phone sheet's header says them (blockWhen),
// the done word from w.blockAria.
import type { Block, Category } from "./model";
import { blockWhen } from "./sheet";
import { LIB_EN, type LibWords } from "./words";

/** The areas a block is in as one phrase: "Rest" / "Rest and People" / "Rest, People and Work"; the buffer's
 * name for a buffer; "?" mirrors the block's visible fallback. */
export const blockWho = (
  p: Pick<Block, "catIds" | "buffer">,
  cats: readonly Category[],
  w: LibWords = LIB_EN,
): string => {
  const names = p.buffer
    ? [w.panel.buffer]
    : p.catIds.map((id) => cats.find((c) => c.id === id)?.name).filter((n): n is string => !!n);
  return names.length === 0
    ? "?"
    : names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} ${w.blockAria.and} ${names[names.length - 1]}`;
};

export const blockAriaLabel = (
  p: Pick<Block, "day" | "start" | "mins" | "done" | "catIds" | "buffer" | "label">,
  cats: readonly Category[],
  w: LibWords = LIB_EN,
): string => {
  const who = blockWho(p, cats, w);
  const parts = [who];
  if (p.label) parts.push(p.label);
  parts.push(blockWhen(p, w));
  if (p.done) parts.push(w.blockAria.done);
  return parts.join(", ");
};
