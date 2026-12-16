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
