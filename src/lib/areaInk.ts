// Readable text in an area's colour (JP, 2026-12-16: the starting colours felt too dark, so they
// are lighter now, and a light colour can't carry text on its own).
//
// Outlines, tints, bars and dots keep the area's own colour. Text in that colour is the area's
// colour pulled toward the theme's ink: darker on paper, lighter at night, always readable
// (at least 4.5:1 on the card for every palette colour; see areaInk.test.ts). Text ON a filled
// area colour (a solid done block, an armed chip) is ink or white, whichever reads better.

/** CSS colour for text in an area's colour, following the theme through `--c-ink`. */
export const areaText = (color: string): string => `color-mix(in oklab, ${color} 55%, var(--c-ink))`;

const HEX = /^#([0-9a-f]{6})$/i;
const channel = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** WCAG relative luminance of a #rrggbb colour, or null for anything else. */
export function luminance(hex: string): number | null {
  const m = HEX.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => channel(v / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio of two #rrggbb colours (1 when either can't be read). */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  if (x === null || y === null) return 1;
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Dark text for light fills: the paper theme's ink, which reads on any light colour. */
export const DARK_TEXT = "#2a2622";
/** White or dark text on a fill of this colour, whichever has more contrast (white when unknown). */
export const textOnFill = (color: string): string =>
  contrast(DARK_TEXT, color) > contrast("#ffffff", color) ? DARK_TEXT : "#fff";
