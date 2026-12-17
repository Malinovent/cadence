// Keyboard & screen readers (a11y, 2026-11-20): the one-line accessible name of a placed block,
// "Rest, Mon · 9am–10am, done". Pieces reused: the area names from blockWho, the day and time exactly
// as the phone sheet's header says them (blockWhen), the lead time exactly as the block editor's
// picker says it (remindLabel), the done word from w.blockAria.
import type { PushState } from "../sync/pushDevice";
import { blockWho } from "./blockWho";
import type { Block, Category } from "./model";
import { remindLabel } from "./remind";
import { remindBell } from "./remindUi";
import { blockWhen } from "./sheet";
import { LIB_EN, type LibWords } from "./words";

export { blockWho };

/**
 * `push` is this device's notification state, the same value the bell is drawn from: a dimmed bell
 * is the only sign a sighted person gets that a reminder will not arrive here, and for a screen
 * reader this name IS that indicator. Left out (or not read yet) it speaks the careful answer.
 */
export const blockAriaLabel = (
  p: Pick<Block, "day" | "start" | "mins" | "done" | "catIds" | "buffer" | "label" | "remind">,
  cats: readonly Category[],
  w: LibWords = LIB_EN,
  push: PushState | null = null,
): string => {
  const who = blockWho(p, cats, w);
  const parts = [who];
  if (p.label) parts.push(p.label);
  parts.push(blockWhen(p, w));
  // the bell on the block is for the eye only: this is the only place the reminder is spoken, and
  // the only place its "but not here" can be, so it comes from the bell's own function
  const bell = remindBell(p.remind, push);
  if (p.remind !== undefined) parts.push(w.blockAria.remind(remindLabel(p.remind, w)));
  if (bell === "dim") parts.push(w.blockAria.remindNotHere);
  if (p.done) parts.push(w.blockAria.done);
  return parts.join(", ");
};
