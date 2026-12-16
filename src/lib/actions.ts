// Pure state transitions. Each takes CadenceData and returns new CadenceData,
// or the same reference when nothing changes. Inputs are never mutated.
import { legacyTarget } from "./guardrail";
import { BUFFER_ID, BUFFER_MINS, DAY_END, DAY_START, PALETTE, STEP } from "./constants";
import type { Block, CadenceData, Category, HistoryEntry, Streaks, Template, Weeks } from "./model";
import { afterBlockTick, releaseRemoved, unsortArea } from "./tasks";
import { resizeBlock, resolvePlacement, type Bounds } from "./placement";
import { uid as defaultUid } from "./uid";

export type WeekIndex = 0 | 1;
// bounds: the hours the calendar shows (Settings → Your day, JP 2026-11-07); 7:00–23:00 when not given
export type Deps = { uid?: () => string; now?: () => number; bounds?: Bounds };

const BOUNDS: Bounds = [DAY_START, DAY_END];

/** Default length when placing from the tray: the area's usual block, or BUFFER_MINS for a buffer. */
export const placeMins = (cats: readonly Category[], catId: string): number | undefined =>
  catId === BUFFER_ID ? BUFFER_MINS : cats.find((c) => c.id === catId)?.blockMins;

export const isBuffer = (p: { buffer?: true }): boolean => p.buffer === true;

const withWeek = (data: CadenceData, week: WeekIndex, blocks: Block[]): CadenceData => {
  const weeks: Weeks = [data.weeks[0], data.weeks[1]];
  weeks[week] = blocks;
  return { ...data, weeks };
};

// map every block in both weeks; returns `data` itself when fn changes nothing
const mapBlocks = (data: CadenceData, fn: (p: Block) => Block): CadenceData => {
  let changed = false;
  const map = (w: Block[]) =>
    w.map((p) => {
      const q = fn(p);
      if (q !== p) changed = true;
      return q;
    });
  const weeks: Weeks = [map(data.weeks[0]), map(data.weeks[1])];
  return changed ? { ...data, weeks } : data;
};

export const placeBlock = (
  data: CadenceData,
  week: WeekIndex,
  catId: string,
  day: number,
  start: number,
  mins?: number,
  deps: Deps = {},
): CadenceData => {
  const dur = mins || placeMins(data.cats, catId);
  if (!dur) return data;
  const blocks = data.weeks[week];
  const r = resolvePlacement(blocks, day, start, dur, null, deps.bounds ?? BOUNDS, STEP);
  if (!r) return data; // day full — nothing to do
  const id = (deps.uid ?? defaultUid)();
  const base = { id, day, start: r.start, mins: r.mins, label: "", desc: "", done: false };
  return withWeek(data, week, [
    ...blocks,
    catId === BUFFER_ID ? { ...base, catIds: [], buffer: true as const } : { ...base, catIds: [catId] },
  ]);
};

export const moveBlock = (
  data: CadenceData,
  week: WeekIndex,
  id: string,
  day: number,
  start: number,
  deps: Deps = {},
): CadenceData => {
  const blocks = data.weeks[week];
  const p = blocks.find((x) => x.id === id);
  if (!p) return data;
  const r = resolvePlacement(blocks, day, start, p.mins, id, deps.bounds ?? BOUNDS, STEP);
  if (!r) return data; // no room — leave where it was
  if (p.day === day && p.start === r.start && p.mins === r.mins) return data;
  // may shrink to fit the target gap
  return withWeek(
    data,
    week,
    blocks.map((x) => (x === p ? { ...p, day, start: r.start, mins: r.mins } : x)),
  );
};

export const resize = (
  data: CadenceData,
  week: WeekIndex,
  id: string,
  edge: "top" | "bottom",
  origStart: number,
  origMins: number,
  deltaSlots: number,
  deps: Deps = {},
): CadenceData => {
  const blocks = data.weeks[week];
  const next = resizeBlock(blocks, id, edge, origStart, origMins, deltaSlots, deps.bounds ?? BOUNDS, STEP);
  if (next === blocks) return data;
  const i = blocks.findIndex((x) => x.id === id);
  if (blocks[i].start === next[i].start && blocks[i].mins === next[i].mins) return data;
  return withWeek(data, week, next);
};

// add a second (or third) category to an existing block; an area dropped on a buffer fills it
// (the buffer becomes a block of that area); a buffer can't be added as a tag
export const addTag = (data: CadenceData, id: string, catId: string): CadenceData =>
  catId === BUFFER_ID
    ? data
    : mapBlocks(data, (p) => {
        if (p.id !== id || p.catIds.includes(catId)) return p; // already tagged
        if (isBuffer(p)) {
          const { buffer: _drop, ...rest } = p;
          void _drop;
          return { ...rest, catIds: [catId] };
        }
        return { ...p, catIds: [...p.catIds, catId] };
      });

export const removeTag = (data: CadenceData, id: string, catId: string): CadenceData =>
  mapBlocks(data, (p) => {
    if (p.id !== id || p.catIds.length <= 1 || !p.catIds.includes(catId)) return p; // must keep at least one
    return { ...p, catIds: p.catIds.filter((x) => x !== catId) };
  });

export const updateBlock = (data: CadenceData, id: string, patch: Partial<Omit<Block, "id">>): CadenceData =>
  mapBlocks(data, (p) => (p.id === id ? { ...p, ...patch } : p));

// also drops its history, so a deleted block no longer counts toward stats
export const removeBlock = (data: CadenceData, id: string): CadenceData => {
  const has = (w: Block[]) => w.some((p) => p.id === id);
  const inHistory = data.history.some((e) => e.id === id);
  if (!has(data.weeks[0]) && !has(data.weeks[1]) && !inHistory) return data;
  const next: CadenceData = {
    ...data,
    weeks: [data.weeks[0].filter((p) => p.id !== id), data.weeks[1].filter((p) => p.id !== id)],
    history: inHistory ? data.history.filter((e) => e.id !== id) : data.history,
  };
  return releaseRemoved(data, next); // S1.5: its tasks go back to their list
};

// done: log one history entry per tagged category, each with the FULL duration.
// undone: remove this block's entries.
export const toggleDone = (data: CadenceData, week: WeekIndex, id: string, deps: Deps = {}): CadenceData => {
  const blocks = data.weeks[week];
  const p = blocks.find((x) => x.id === id);
  if (!p || isBuffer(p)) return data; // buffers have no tick
  const q = { ...p, done: !p.done };
  let history: HistoryEntry[];
  if (q.done) {
    const stamp = (deps.now ?? Date.now)();
    history = [...data.history, ...q.catIds.map((cid) => ({ id: q.id, catId: cid, mins: q.mins, date: stamp }))];
  } else {
    history = data.history.filter((e) => e.id !== q.id);
  }
  // S1.5: a single-task block finishes its task; otherwise unticked tasks go back to their list
  return afterBlockTick(
    {
      ...withWeek(
        data,
        week,
        blocks.map((x) => (x === p ? q : x)),
      ),
      history,
    },
    q,
    deps,
  );
};

export const saveTemplate = (data: CadenceData, week: WeekIndex, name?: string, deps: Deps = {}): CadenceData => {
  const finalName = (name && name.trim()) || `Template ${data.templates.length + 1}`;
  const tpl: Template = {
    id: (deps.uid ?? defaultUid)(),
    name: finalName,
    blocks: data.weeks[week].map((p) => ({
      catIds: [...p.catIds],
      day: p.day,
      start: p.start,
      mins: p.mins,
      label: p.label,
      desc: p.desc || "",
      ...(isBuffer(p) ? { buffer: true as const } : {}),
      ...(p.remind !== undefined ? { remind: p.remind } : {}),
    })),
  };
  return { ...data, templates: [...data.templates, tpl] };
};

// replaces the week with fresh, not-done copies of the template's blocks;
// tags of categories deleted since the save are stripped, untagged blocks dropped
export const applyTemplate = (data: CadenceData, week: WeekIndex, templateId: string, deps: Deps = {}): CadenceData => {
  const tpl = data.templates.find((t) => t.id === templateId);
  if (!tpl) return data;
  const makeId = deps.uid ?? defaultUid;
  const known = new Set(data.cats.map((c) => c.id));
  const blocks: Block[] = [];
  for (const b of tpl.blocks) {
    if (isBuffer(b)) {
      blocks.push({ ...b, catIds: [], id: makeId(), done: false });
      continue;
    }
    const catIds = b.catIds.filter((c) => known.has(c));
    if (catIds.length) blocks.push({ ...b, catIds, id: makeId(), done: false });
  }
  return releaseRemoved(data, withWeek(data, week, blocks)); // S1.5: the replaced blocks' tasks go back
};

// Next week starts with a choice (JP, 2026-12-16): "Copy this week" puts this week's blocks in
// next week, as fresh copies with every tick cleared (tasks stay where they are).
export const copyThisWeek = (data: CadenceData, deps: Deps = {}): CadenceData => {
  if (data.weeks[0].length === 0) return data;
  const makeId = deps.uid ?? defaultUid;
  const blocks = data.weeks[0].map((b) => {
    const { sourceTaskId: _drop, ...rest } = b;
    void _drop;
    return { ...rest, id: makeId(), done: false };
  });
  return releaseRemoved(data, withWeek(data, 1, blocks));
};

// Day templates (JP, 2026-11-08): one day of a week, saved to be used on any day.
export const saveDayTemplate = (
  data: CadenceData,
  week: WeekIndex,
  day: number,
  name?: string,
  deps: Deps = {},
): CadenceData => {
  const finalName = (name && name.trim()) || `Day ${data.templates.filter((t) => t.day).length + 1}`;
  const tpl: Template = {
    id: (deps.uid ?? defaultUid)(),
    name: finalName,
    day: true,
    blocks: data.weeks[week]
      .filter((p) => p.day === day)
      .map((p) => ({
        catIds: [...p.catIds],
        day: 0,
        start: p.start,
        mins: p.mins,
        label: p.label,
        desc: p.desc || "",
        ...(isBuffer(p) ? { buffer: true as const } : {}),
        ...(p.remind !== undefined ? { remind: p.remind } : {}),
      })),
  };
  return { ...data, templates: [...data.templates, tpl] };
};

// the day's blocks are replaced by fresh copies of the day template's; the rest of the week stays.
// Tags of areas deleted since the save are stripped, untagged blocks dropped (like applyTemplate).
export const applyDayTemplate = (
  data: CadenceData,
  week: WeekIndex,
  templateId: string,
  day: number,
  deps: Deps = {},
): CadenceData => {
  const tpl = data.templates.find((t) => t.id === templateId);
  if (!tpl || day < 0 || day > 6) return data;
  const makeId = deps.uid ?? defaultUid;
  const known = new Set(data.cats.map((c) => c.id));
  const fresh: Block[] = [];
  for (const b of tpl.blocks) {
    if (isBuffer(b)) {
      fresh.push({ ...b, day, catIds: [], id: makeId(), done: false });
      continue;
    }
    const catIds = b.catIds.filter((c) => known.has(c));
    if (catIds.length) fresh.push({ ...b, day, catIds, id: makeId(), done: false });
  }
  const kept = data.weeks[week].filter((p) => p.day !== day);
  return releaseRemoved(data, withWeek(data, week, [...kept, ...fresh]));
};

export const deleteTemplate = (data: CadenceData, id: string): CadenceData =>
  data.templates.some((t) => t.id === id) ? { ...data, templates: data.templates.filter((t) => t.id !== id) } : data;

// Roll forward: week 1 done minutes vs target update streaks, week 2 becomes week 1.
export const advanceWeek = (data: CadenceData): CadenceData => {
  const streaks: Streaks = { ...data.streaks };
  data.cats.forEach((c) => {
    const doneMins = data.weeks[0].filter((p) => p.catIds.includes(c.id) && p.done).reduce((s, p) => s + p.mins, 0);
    const met = doneMins >= c.targetMins;
    const cur = streaks[c.id] || { count: 0 };
    streaks[c.id] = { count: met ? cur.count + 1 : 0 }; // legacy drops lastWeek
  });
  // S1.5: tasks never roll forward; week 1's tasks go back to their list
  return releaseRemoved(data, { ...data, streaks, weeks: [data.weeks[1], []] });
};

// clears history and streaks, and done flags so nothing re-logs
export const resetStats = (data: CadenceData): CadenceData => ({
  ...data,
  history: [],
  streaks: {},
  weeks: [data.weeks[0].map((p) => ({ ...p, done: false })), data.weeks[1].map((p) => ({ ...p, done: false }))],
});

// A new limit also rewrites the legacy targetMins beside it; targetMins alone can't be set any more.
export const updateCat = (
  data: CadenceData,
  id: string,
  patch: Partial<Omit<Category, "id" | "targetMins">>,
): CadenceData =>
  data.cats.some((c) => c.id === id)
    ? {
        ...data,
        cats: data.cats.map((c) =>
          c.id === id ? { ...c, ...patch, ...(patch.limit ? { targetMins: legacyTarget(patch.limit) } : {}) } : c,
        ),
      }
    : data;

export const addCat = (data: CadenceData, deps: Deps = {}, name = "New"): CadenceData => ({
  ...data,
  cats: [
    ...data.cats,
    {
      id: (deps.uid ?? defaultUid)(),
      name,
      color: PALETTE[data.cats.length % PALETTE.length],
      targetMins: 60,
      blockMins: 60,
      limit: { kind: "floor", min: 60 },
    },
  ],
});

// strips the tag from blocks, drops blocks left untagged, drops its history
export const removeCat = (data: CadenceData, id: string): CadenceData => {
  const strip = (w: Block[]) =>
    w.some((p) => p.catIds.includes(id))
      ? w
          .map((p) => (p.catIds.includes(id) ? { ...p, catIds: p.catIds.filter((x) => x !== id) } : p))
          .filter((p) => p.catIds.length > 0 || isBuffer(p))
      : w;
  const cats = data.cats.filter((c) => c.id !== id);
  const weeks: Weeks = [strip(data.weeks[0]), strip(data.weeks[1])];
  const history = data.history.filter((e) => e.catId !== id);
  const unchanged =
    cats.length === data.cats.length &&
    weeks[0] === data.weeks[0] &&
    weeks[1] === data.weeks[1] &&
    history.length === data.history.length;
  // S1.5: tasks that had this area forget it; tasks of blocks dropped with it go back to their list
  const next = unchanged ? data : releaseRemoved(data, { ...data, cats, weeks, history });
  return unsortArea(next, id);
};

// ---- tasks: see tasks.ts (S1.5) ----
export const replaceAll = (_data: CadenceData, next: CadenceData): CadenceData => next;
