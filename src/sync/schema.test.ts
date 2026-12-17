// The sync backend's SQL (supabase/schema.sql) read as text: the privileges the browser needs.
//
// The app reads two things from the browser with the anon key and the signed-in person's token:
// `entitlements` (isPro, useEarlyBird) and `cadence_state` (pull). Row Level Security decides
// WHICH rows come back, but a table privilege decides whether the read is allowed at all — and a
// missing GRANT fails with 42501 before any policy runs. The app reports that as "sync error"
// (JP's friend and JP himself, 2026-12-16), so the grants are pinned here rather than left to
// Supabase's defaults, which this project doesn't have.
import { describe, expect, it } from "vitest";
// Vite hands the file over as text, so this needs no Node APIs and typechecks with the app.
import sql from "../../supabase/schema.sql?raw";

/** `grant <priv> on table <name> to <role>` with any spacing, case-insensitive. */
const grants = (table: string, priv: string, role: string) =>
  new RegExp(`grant[^;]*\\b${priv}\\b[^;]*\\bon\\s+table\\s+public\\.${table}\\b[^;]*\\bto\\b[^;]*\\b${role}\\b`, "is").test(
    sql,
  );

describe("schema.sql: the privileges the browser needs", () => {
  it("lets a signed-in person read their entitlements row (RLS still picks the row)", () => {
    expect(grants("entitlements", "select", "authenticated")).toBe(true);
  });

  it("keeps anonymous visitors out of entitlements", () => {
    expect(/revoke\s+all[^;]*\bon\s+table\s+public\.entitlements\b[^;]*\banon\b/is.test(sql)).toBe(true);
  });

  it("still grants cadence_state to signed-in people only", () => {
    expect(grants("cadence_state", "select", "authenticated")).toBe(true);
    expect(grants("cadence_state", "insert", "authenticated")).toBe(true);
    expect(grants("cadence_state", "update", "authenticated")).toBe(true);
    expect(/revoke\s+all[^;]*\bon\s+table\s+public\.cadence_state\b[^;]*\banon\b/is.test(sql)).toBe(true);
  });
});

describe("schema.sql: row level security", () => {
  // Policies are worth nothing until RLS is switched on: without these two words a table's grants
  // let any signed-in caller read every row, and every policy assertion in this file still passes.
  // All four tables, not only the reminder ones — the hole is the same shape on each.
  it.each(["cadence_state", "entitlements", "push_subscriptions", "reminders"])(
    "is enabled on %s",
    (table) => {
      expect(
        new RegExp(`alter\\s+table\\s+public\\.${table}\\s+enable\\s+row\\s+level\\s+security`, "i").test(sql),
      ).toBe(true);
    },
  );

  it("covers every table in the file", () => {
    // so a fifth table cannot arrive with no RLS and no failing test
    const tables = [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi)].map((m) => m[1]);
    expect(tables.sort()).toEqual(["cadence_state", "entitlements", "push_subscriptions", "reminders"]);
  });
});

describe("schema.sql: reminders", () => {
  it("lets a signed-in person keep their own subscriptions and reminders", () => {
    for (const t of ["push_subscriptions", "reminders"]) {
      expect(grants(t, "select", "authenticated")).toBe(true);
      expect(grants(t, "insert", "authenticated")).toBe(true);
      expect(grants(t, "update", "authenticated")).toBe(true);
      expect(grants(t, "delete", "authenticated")).toBe(true);
      expect(new RegExp(`revoke\\s+all[^;]*\\bon\\s+table\\s+public\\.${t}\\b[^;]*\\banon\\b`, "is").test(sql)).toBe(true);
    }
  });

  it("scopes every reminders policy to the signed-in person and never to Pro", () => {
    // Reminders are free (JP, 2026-12-16): a has_pro() on any of these policies would silently give
    // every free account no reminders. The region is cut by markers in the SQL, so an edit that moves
    // a policy out of it, or drops a marker, fails here instead of passing by checking nothing.
    const start = sql.indexOf("-- reminders: policies begin");
    const end = sql.indexOf("-- reminders: policies end");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const region = sql.slice(start, end);
    const policies = region.split(";").filter((st) => /create\s+policy/i.test(st));
    for (const t of ["push_subscriptions", "reminders"]) {
      for (const cmd of ["select", "insert", "update", "delete"]) {
        const found = policies.filter(
          (st) => new RegExp(`\\bon\\s+public\\.${t}\\b`, "i").test(st) && new RegExp(`\\bfor\\s+${cmd}\\b`, "i").test(st),
        );
        expect(found, `${t} ${cmd} policy`).toHaveLength(1);
        expect(found[0], `${t} ${cmd} policy names auth.uid()`).toMatch(/auth\.uid\(\)/i);
      }
    }
    expect(policies).toHaveLength(8);
    expect(region).not.toMatch(/has_pro/i);
  });

  it("clears the sent mark only when the block's moment moved", () => {
    // the once-per-occurrence rule lives in this one clause
    expect(/on\s+conflict[^;]*\bsent_at\s*=\s*case\s+when[^;]*\bat\b[^;]*is\s+distinct\s+from/is.test(sql)).toBe(true);
    // ...and the branches the right way round: moved -> null (re-arm), unchanged -> keep what it was
    expect(/\bsent_at\s*=\s*case\s+when\s+r\.at\s+is\s+distinct\s+from\s+excluded\.at\s+then\s+null\s+else\s+r\.sent_at\s+end/is.test(sql)).toBe(true);
  });

  it("keys reminders per device, and only lets a device's owner write to it", () => {
    // (user_id, block_id) would let the last device to open the app wipe the other's reminders
    expect(/create\s+table[^;]*public\.reminders[^;]*primary\s+key\s*\(\s*endpoint\s*,\s*block_id\s*\)/is.test(sql)).toBe(true);
    expect(/on\s+conflict\s*\(\s*endpoint\s*,\s*block_id\s*\)\s*do\s+update/is.test(sql)).toBe(true);
    // the owner of a reminder must be the owner of its device, enforced by the foreign key itself
    expect(/foreign\s+key\s*\(\s*user_id\s*,\s*endpoint\s*\)\s*references\s+public\.push_subscriptions\s*\(\s*user_id\s*,\s*endpoint\s*\)/is.test(sql)).toBe(true);
    expect(/constraint\s+push_subscriptions_user_endpoint_key\s+unique\s*\(\s*user_id\s*,\s*endpoint\s*\)/is.test(sql)).toBe(true);
    // set_reminders refuses an endpoint that is not the caller's
    const fn = sql.slice(sql.indexOf("function public.set_reminders"));
    expect(/not\s+exists\s*\([^;]*push_subscriptions[^;]*endpoint\s*=\s*p_endpoint[^;]*user_id\s*=\s*v_uid[^;]*\)\s*then\s+raise[^;]*42501/is.test(fn)).toBe(true);
  });

  it("uploads per device, under the caller's own rights, with no Pro check", () => {
    const fn = sql.slice(sql.indexOf("function public.set_reminders"));
    expect(fn).toMatch(/set_reminders\(p_endpoint text, p_reminders jsonb\)/i);
    expect(fn).toMatch(/security invoker/i);
    // an empty search_path, like every other function here: the function's own unqualified names
    // can then resolve to nothing a caller planted on theirs
    expect(fn).toMatch(/set\s+search_path\s*=\s*''/i);
    expect(fn).toMatch(/42501/);
    expect(fn).toMatch(/revoke execute on function public\.set_reminders\(text, jsonb\) from public, anon/i);
    expect(fn).toMatch(/grant execute on function public\.set_reminders\(text, jsonb\) to authenticated/i);
    expect(fn).not.toMatch(/has_pro/i);
  });

  it("deletes the device's rows that are not in the upload, and all of them for an empty upload", () => {
    // a null in a NOT IN list deletes nothing, so the ids are collected with nulls stripped and
    // compared with <> all over an array; an empty array makes <> all true for every row.
    const fn = sql.slice(sql.indexOf("function public.set_reminders"));
    expect(fn).toMatch(/delete\s+from\s+public\.reminders[^;]*<>\s*all\s*\(\s*v_ids\s*\)/is);
    expect(fn).not.toMatch(/not\s+in\b/i);
    expect(fn).toMatch(/coalesce\([^;]*'\{\}'/is);
  });
});
