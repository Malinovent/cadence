// How a ticked block looks (JP, 2026-11-08: "a setting that can toggle this solid color versus
// transparent"): "soft", the area's light tint with ink text (the default since sprint 1), or
// "solid", filled with the area's colour and white text, the first version's look (JP: "make them
// match the colors we had in the first iteration"; legacy/cadence.html).

import { DARK_TEXT, textOnFill } from "./areaInk";

export type DoneStyle = "soft" | "solid";
export const DONE_STYLES: readonly DoneStyle[] = ["soft", "solid"];

export const parseDoneStyle = (v: unknown): DoneStyle => (v === "solid" ? "solid" : "soft");

/** The first version's solid block: white text, the duration a little softer, a see-through tick. */
export const SOLID_TEXT = "#fff";
export const SOLID_TEXT_SOFT = "rgba(255,255,255,0.85)";
export const SOLID_TICK = "rgba(255,255,255,0.25)";
/**
 * Solid on a light area colour (2026-12-16: the starting colours are lighter now): dark text, a
 * softer dark for the duration and a see-through dark tick, wherever dark reads better than white.
 */
export function solidInk(fill: string): { text: string; soft: string; tick: string } {
  if (textOnFill(fill) === "#fff") return { text: SOLID_TEXT, soft: SOLID_TEXT_SOFT, tick: SOLID_TICK };
  return { text: DARK_TEXT, soft: "rgba(42,38,34,0.8)", tick: "rgba(42,38,34,0.15)" };
}
/** Soft: the area's colour at ~18% over the card, as an 8-digit hex alpha */
export const SOFT_TINT = "2e";
