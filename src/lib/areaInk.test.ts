import { describe, expect, it } from "vitest";
import { areaText, contrast, DARK_TEXT, luminance, textOnFill } from "./areaInk";
import { DEFAULT_CATEGORIES, PALETTE } from "./constants";

// the oklab mix the browser does for areaText, to check what people actually read
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const unlin = (c: number) => {
  const v = Math.min(1, Math.max(0, c));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
};
const rgb = (h: string) => [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255));
const toOk = (h: string) => {
  const [r, g, b] = rgb(h);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const fromOk = ([L, a, b]: number[]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const out = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return "#" + out.map((c) => Math.round(unlin(c) * 255).toString(16).padStart(2, "0")).join("");
};
const mix = (a: string, b: string, p: number) => {
  const A = toOk(a);
  const B = toOk(b);
  return fromOk(A.map((v, i) => v * p + B[i] * (1 - p)));
};
const THEMES = [
  { ink: "#2a2622", card: "#faf6ee" }, // paper
  { ink: "#ece4d6", card: "#24201c" }, // night
  { ink: "#000000", card: "#ffffff" }, // high contrast
];
const colours = [...new Set([...PALETTE, ...DEFAULT_CATEGORIES.map((c) => c.color)])];

describe("text in an area's colour", () => {
  it("mixes the area colour with the theme's ink", () => {
    expect(areaText("#9C80BD")).toBe("color-mix(in oklab, #9C80BD 55%, var(--c-ink))");
  });
  it("reads at 4.5:1 or better on the card, for every palette colour in every theme", () => {
    for (const c of colours)
      for (const t of THEMES) expect(contrast(mix(c, t.ink, 0.55), t.card), `${c} on ${t.card}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("text on a filled area colour", () => {
  it("is dark on the light palette and white on dark colours", () => {
    for (const c of colours) expect(textOnFill(c), c).toBe(DARK_TEXT);
    expect(textOnFill("#4A6489")).toBe("#fff");
  });
  it("reads at 4.5:1 or better on every palette colour", () => {
    for (const c of colours) expect(contrast(textOnFill(c), c), c).toBeGreaterThanOrEqual(4.5);
  });
  it("falls back to white for colours it can't read", () => {
    expect(luminance("red")).toBeNull();
    expect(textOnFill("var(--x)")).toBe("#fff");
  });
});
