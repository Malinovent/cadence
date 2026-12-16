import type { Category } from "./model";

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export const DAY_START = 7 * 60; // 7:00
export const DAY_END = 23 * 60; // 23:00
export const ROW_H = 26; // fixed pixel height per 30-min slot row (desktop)
export const ROW_H_PHONE = 40; // phone one-day view (< 900px)
export const STEP = 30; // fixed: 30-minute slots
export const SNAP_THRESHOLD = 25; // minutes — within this, snap to a neighbor edge

// the default areas a new person starts with; names in their language (S1.9), same ids.
// JP (2026-11-09): they tell the pitch, protect your rest from your work week: floors for rest and
// people, a ceiling for work, a little movement. Same numbers as the purpose page's picture.
// Colours (wireframes, Dec 2026), lightened (JP, 2026-12-16: "too dark"): rest lavender, people
// sage, work soft blue, exercise terracotta. Text in them goes through areaText (lib/areaInk).
export const DEFAULT_CATEGORIES: readonly Category[] = [
  { id: "rest", name: "Rest", color: "#A286C2", targetMins: 600, blockMins: 60, limit: { kind: "floor", min: 600 } },
  { id: "people", name: "People", color: "#7DA477", targetMins: 240, blockMins: 90, limit: { kind: "floor", min: 240 } },
  { id: "work", name: "Work", color: "#6E93C6", targetMins: 0, blockMins: 180, limit: { kind: "ceiling", max: 2400 } },
  { id: "exercise", name: "Exercise", color: "#D9805E", targetMins: 150, blockMins: 60, limit: { kind: "floor", min: 150 } },
];

// The same defaults with the colours they had from 2026-11-09 to the Dec 2026 redesign; people who
// still have them untouched count as untouched defaults.
export const PREV_DEFAULT_CATEGORIES: readonly Category[] = [
  { id: "rest", name: "Rest", color: "#9B4DCA", targetMins: 600, blockMins: 60, limit: { kind: "floor", min: 600 } },
  { id: "people", name: "People", color: "#0CA678", targetMins: 240, blockMins: 90, limit: { kind: "floor", min: 240 } },
  { id: "work", name: "Work", color: "#3C6FE8", targetMins: 0, blockMins: 180, limit: { kind: "ceiling", max: 2400 } },
  { id: "exercise", name: "Exercise", color: "#E8643C", targetMins: 150, blockMins: 60, limit: { kind: "floor", min: 150 } },
];

// The defaults before 2026-11-09 (Exercise, Work at least 20h, Learn, Play). Nobody gets them any
// more; people who still have them untouched count as "untouched defaults" all the same.
export const LEGACY_DEFAULT_CATEGORIES: readonly Category[] = [
  { id: "exercise", name: "Exercise", color: "#E8643C", targetMins: 240, blockMins: 120, limit: { kind: "floor", min: 240 } },
  { id: "work", name: "Work", color: "#3C6FE8", targetMins: 1200, blockMins: 240, limit: { kind: "floor", min: 1200 } },
  { id: "learn", name: "Learn", color: "#1FA98A", targetMins: 240, blockMins: 60, limit: { kind: "floor", min: 240 } },
  { id: "play", name: "Play", color: "#C9A227", targetMins: 240, blockMins: 120, limit: { kind: "floor", min: 240 } },
];

// S1.2 buffer: a block that belongs to no area. BUFFER_ID stands in for a category id in the
// tray, drags and tap-to-place only; a placed buffer is stored as { catIds: [], buffer: true }.
export const BUFFER_ID = "__buffer";
export const BUFFER_MINS = 30;
export const BUFFER_COLOR = "#9a8d7d";

// colours handed out (in order, cycling) to new categories
// light and calm next to the cream paper, never neon (wireframes, Dec 2026; lightened 2026-12-16)
export const PALETTE = ["#D9805E", "#6E93C6", "#5EAA9A", "#C49C42", "#A286C2", "#CC7896", "#7DA477"] as const;

// S1.9: French (Canada) names of the default areas, same ids, colours and guardrails
const DEFAULT_NAMES_FR: Record<string, string> = {
  rest: "Repos",
  people: "Proches",
  work: "Travail",
  exercise: "Exercice",
  learn: "Apprentissage",
  play: "Loisirs",
};
const named = (cats: readonly Category[], lang: "en" | "fr"): Category[] =>
  cats.map((c) => ({ ...c, ...(lang === "fr" ? { name: DEFAULT_NAMES_FR[c.id] ?? c.name } : {}) }));
export const defaultCategories = (lang: "en" | "fr" = "en"): Category[] => named(DEFAULT_CATEGORIES, lang);
export const prevDefaultCategories = (lang: "en" | "fr" = "en"): Category[] => named(PREV_DEFAULT_CATEGORIES, lang);
export const legacyDefaultCategories = (lang: "en" | "fr" = "en"): Category[] => named(LEGACY_DEFAULT_CATEGORIES, lang);
/** Every untouched default set: today's and the old one, in each language. */
export const allDefaultSets = (): Category[][] => [
  defaultCategories("en"),
  defaultCategories("fr"),
  prevDefaultCategories("en"),
  prevDefaultCategories("fr"),
  legacyDefaultCategories("en"),
  legacyDefaultCategories("fr"),
];
