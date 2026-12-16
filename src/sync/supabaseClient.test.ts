import { AuthApiError, AuthRetryableFetchError, AuthWeakPasswordError, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { SyncError } from "./engine";
import { authError, createSupabaseSyncClient } from "./supabaseClient";

describe("authError: what a Supabase auth error means for the person", () => {
  it("tells a wrong password apart from an email not confirmed yet", () => {
    expect(authError(new AuthApiError("Invalid login credentials", 400, "invalid_credentials")).kind).toBe(
      "bad_credentials",
    );
    expect(authError(new AuthApiError("Email not confirmed", 400, "email_not_confirmed")).kind).toBe("not_confirmed");
  });
  it("maps weak passwords, rate limits and network failures", () => {
    expect(authError(new AuthApiError("weak", 422, "weak_password")).kind).toBe("weak_password");
    expect(authError(new AuthApiError("slow down", 429, "over_request_rate_limit")).kind).toBe("rate_limited");
    expect(authError(new AuthApiError("emails", 400, "over_email_send_rate_limit")).kind).toBe("rate_limited");
    expect(authError(new AuthRetryableFetchError("Failed to fetch", 0)).kind).toBe("network");
  });
  it("Supabase's own weak-password error (not an AuthApiError) says so too", () => {
    expect(authError(new AuthWeakPasswordError("Password is known to be weak", 422, ["pwned"])).kind).toBe(
      "weak_password",
    );
  });
  it("anything else is a plain failure", () => {
    expect(authError(new AuthApiError("odd", 400, "something_else")).kind).toBe("failed");
    expect(authError(new Error("boom")).kind).toBe("failed");
  });
});

// isPro: the one read the browser makes against `entitlements`. Pro is sync, so this answer
// decides whether anything syncs at all — and a thrown error here is what the person sees as
// "sync error" (JP, 2026-12-16: the table had no grant for signed-in people).
type DbAnswer = { data?: unknown; error?: { code?: string; message: string }; status?: number };

const fakeDb = (r: DbAnswer): SupabaseClient =>
  ({
    from: () => ({
      select: () => ({
        maybeSingle: async () => ({ data: r.data ?? null, error: r.error ?? null, status: r.status ?? 200 }),
      }),
    }),
  }) as unknown as SupabaseClient;

const isPro = (r: DbAnswer) => createSupabaseSyncClient(fakeDb(r)).isPro();

describe("isPro: does the signed-in email have Pro (sync)?", () => {
  it("says yes for Pro given by hand and for the lifetime purchase", async () => {
    await expect(isPro({ data: { pro: true, early_bird: false } })).resolves.toBe(true);
    await expect(isPro({ data: { pro: false, early_bird: true } })).resolves.toBe(true);
  });

  it("says no when the email has no row, so the app locks instead of failing", async () => {
    await expect(isPro({ data: null })).resolves.toBe(false);
    await expect(isPro({ data: { pro: false, early_bird: false } })).resolves.toBe(false);
  });

  it("says yes when the table isn't deployed: the server doesn't ask for Pro either", async () => {
    await expect(isPro({ error: { code: "PGRST205", message: "not in schema cache" }, status: 404 })).resolves.toBe(
      true,
    );
    await expect(isPro({ error: { code: "42P01", message: "undefined table" }, status: 404 })).resolves.toBe(true);
  });

  it("a refused read is a failure, not a no: Pro stays unknown and the app says sync error", async () => {
    // 42501 is what a missing `grant select ... to authenticated` returns, before any RLS policy runs
    await expect(
      isPro({ error: { code: "42501", message: "permission denied for table entitlements" }, status: 401 }),
    ).rejects.toMatchObject({ kind: "failed" });
  });

  it("a dropped connection reads as offline, not as a failure", async () => {
    await expect(isPro({ error: { message: "TypeError: Failed to fetch" }, status: 0 })).rejects.toMatchObject({
      kind: "network",
    });
  });

  it("throws SyncError so the engine can tell offline from broken", async () => {
    await expect(isPro({ error: { message: "boom" }, status: 500 })).rejects.toBeInstanceOf(SyncError);
  });
});
