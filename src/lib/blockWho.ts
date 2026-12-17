// The areas a block is in, as one phrase. Shared vocabulary: the accessible name of a placed block
// (blockAria.ts) and a reminder's title when the block has none (remind.ts) both say it the same way,
// and keeping it here lets blockAria.ts name a block's reminder without the two importing each other.
import type { Block, Category } from "./model";
import { LIB_EN, type LibWords } from "./words";

/** "Rest" / "Rest and People" / "Rest, People and Work"; the buffer's name for a buffer; "?" mirrors
 * the block's visible fallback. */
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
