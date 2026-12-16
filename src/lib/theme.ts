// The app's look (JP, 2026-11-08): paper (as it has always been), night, or high contrast, or
// following the device's light/dark setting. Per device; area colours never change.

export type Theme = "paper" | "night" | "contrast";
export type ThemeChoice = Theme | "device";
export const THEME_CHOICES: readonly ThemeChoice[] = ["paper", "night", "contrast", "device"];

/** The saved choice; paper for anything missing or odd, so nobody's look changes by surprise. */
export const parseTheme = (raw: string | null): ThemeChoice =>
  THEME_CHOICES.includes(raw as ThemeChoice) ? (raw as ThemeChoice) : "paper";

/** The theme to draw: "device" is night when the device is dark, paper otherwise. */
export const resolveTheme = (choice: ThemeChoice, deviceDark: boolean): Theme =>
  choice === "device" ? (deviceDark ? "night" : "paper") : choice;

/** Every colour the app's own look uses, by role. */
export type Palette = {
  ink: string; // text, outlines, filled buttons
  paper: string; // the page
  paper2: string; // a second, quieter surface
  line: string; // hairlines, grid rows
  card: string; // cards, blocks, chips
  field: string; // inputs
  soft: string; // secondary text
  muted: string; // labels, notes
  faint: string; // done, disabled
  danger: string; // delete marks
  warn: string; // past an "at most" limit: a saturated warning red (JP, 2026-11-08)
  done: string; // "done" green
  onDone: string; // text drawn on the done green (buttons, checkmarks)
  dots: string; // the page's dot pattern
  scroll: string; // scrollbars
  rust: string; // an area's hours short of its floor (outline) or past its ceiling (fill), wireframes Dec 2026
};

export const PALETTES: Record<Theme, Palette> = {
  paper: {
    // wireframes (Dec 2026): the same cream and ink, a touch warmer and flatter (no dot pattern)
    ink: "#2a2622",
    paper: "#f3ede2",
    paper2: "#ece6da",
    line: "#cfc5b5",
    card: "#faf6ee",
    field: "#ffffff",
    soft: "#4a433b",
    muted: "#5e564d",
    faint: "#6b6258",
    danger: "#a64434",
    warn: "#dc2626",
    done: "#0c6f5b",
    onDone: "#ffffff",
    dots: "#f3ede2",
    scroll: "#cfc5b5",
    rust: "#8a4a2e",
  },
  night: {
    ink: "#ece4d6",
    paper: "#1c1916",
    paper2: "#262220",
    line: "#3d3630",
    card: "#24201c",
    field: "#2d2824",
    soft: "#cbbfae",
    muted: "#a99d8c",
    faint: "#9c9181",
    danger: "#e08a78",
    warn: "#f05252",
    done: "#3fcca8",
    onDone: "#1c1916",
    dots: "#28231f",
    scroll: "#4a433b",
    rust: "#e0936f",
  },
  contrast: {
    ink: "#000000",
    paper: "#ffffff",
    paper2: "#eeeeee",
    line: "#6b6b6b",
    card: "#ffffff",
    field: "#ffffff",
    soft: "#1a1a1a",
    muted: "#333333",
    faint: "#4d4d4d",
    danger: "#9b2c1f",
    warn: "#c81e1e",
    done: "#00745a",
    onDone: "#ffffff",
    dots: "#ffffff",
    scroll: "#6b6b6b",
    rust: "#7a2e12",
  },
};

/** The CSS variables for one palette: `--c-ink: #2b2622; …` */
export const paletteVars = (p: Palette): string =>
  (Object.keys(p) as (keyof Palette)[]).map((k) => `--c-${k}: ${p[k]};`).join(" ");
