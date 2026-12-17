// The sender (supabase/functions/send-reminders) as far as this repo can reach it.
//
// There is no Deno and no Supabase here, so `index.ts` itself cannot run: its glue is pinned as
// text, the way schema.test.ts pins the SQL. Everything that decides WHAT goes out and HOW it is
// wrapped lives in `push.ts`, which is plain TypeScript over Web Crypto — the same API in Deno and
// in Node — so it runs here for real: a push really is signed and really is encrypted below, and
// the test takes the subscribed device's side to open it again.
import { describe, expect, it } from "vitest";
import index from "../../supabase/functions/send-reminders/index.ts?raw";
import sql from "../../supabase/schema.sql?raw";
import {
  encryptPayload,
  importVapidKeys,
  isGone,
  isTooLate,
  LATE_WINDOW_MINUTES,
  RECORD_SIZE,
  sendWebPush,
  TTL_SECONDS,
  type ReminderPayload,
} from "../../supabase/functions/send-reminders/push.ts";

// The device's own small toolkit, written here rather than imported: the module under test never
// gets to vouch for its own base64url or its own key derivation.
type Bytes = Uint8Array<ArrayBuffer>;
const toBytes = (b64url: string): Bytes =>
  Uint8Array.from(
    atob(b64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64url.length / 4) * 4, "=")),
    (c) => c.charCodeAt(0),
  );
const toB64url = (bytes: Bytes): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const utf8 = (s: string): Bytes => new TextEncoder().encode(s);
const join = (...parts: Bytes[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const MINUTE = 60_000;

// ---- a device that allowed notifications, and the push service it is subscribed to ----

const ENDPOINT = "https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV";

const fakeDevice = async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));
  return {
    privateKey: pair.privateKey,
    publicRaw,
    authSecret,
    subscription: { endpoint: ENDPOINT, p256dh: toB64url(publicRaw), auth: toB64url(authSecret) },
  };
};

const fakeVapid = async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicKey: toB64url(publicRaw), privateKey: jwk.d!, verifyKey: pair.publicKey };
};

/** Captures the one request sendWebPush makes and answers it with `status`. */
const capturingFetch = (status = 201) => {
  const calls: { url: string; headers: Headers; body: Bytes }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: new Uint8Array(init?.body as Bytes),
    });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
};

const send = async (
  payload: ReminderPayload,
  opts: { status?: number; now?: Date } = {},
): Promise<{ status: number; calls: ReturnType<typeof capturingFetch>["calls"]; verifyKey: CryptoKey }> => {
  const device = await fakeDevice();
  const vapid = await fakeVapid();
  const keys = await importVapidKeys(vapid.publicKey, vapid.privateKey);
  const net = capturingFetch(opts.status);
  const status = await sendWebPush(
    device.subscription,
    payload,
    { keys, subject: "mailto:aide@rebalanceweek.com" },
    { fetch: net.fetch, now: () => opts.now ?? new Date() },
  );
  return { status, calls: net.calls, verifyKey: vapid.verifyKey };
};

// ---- the subscribed device's side: RFC 8188 framing, RFC 8291 key derivation ----

const hmac = async (key: Bytes, data: Bytes): Promise<Bytes> => {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
};
const hkdf = async (salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> =>
  (await hmac(await hmac(salt, ikm), join(info, Uint8Array.of(1)))).slice(0, length);

/** Unwraps a body the way a browser would, with nothing but this device's own keys. */
const readAsTheDeviceWould = async (
  body: Bytes,
  device: Awaited<ReturnType<typeof fakeDevice>>,
): Promise<string> => {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const serverPublicRaw = body.slice(21, 21 + idlen);
  const ciphertext = body.slice(21 + idlen);
  const serverPublic = await crypto.subtle.importKey(
    "raw",
    serverPublicRaw,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: serverPublic }, device.privateKey, 256),
  );
  const keyInfo = join(utf8("WebPush: info"), Uint8Array.of(0), device.publicRaw, serverPublicRaw);
  const ikm = await hkdf(device.authSecret, shared, keyInfo, 32);
  const cek = await hkdf(salt, ikm, join(utf8("Content-Encoding: aes128gcm"), Uint8Array.of(0)), 16);
  const nonce = await hkdf(salt, ikm, join(utf8("Content-Encoding: nonce"), Uint8Array.of(0)), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ciphertext));
  expect(plain.at(-1), "the last record ends with the 0x02 delimiter").toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
};

// ---- the known answer: RFC 8291 §5 with its intermediate values from Appendix A ----
//
// Every input a sender chooses at random is given there, so the whole record is reproducible to the
// byte. This is the one test that can tell a self-consistent implementation from a correct one, and
// it is the only warning anyone will ever get about a wrong encryption: a wrong SIGNATURE comes back
// 401 and lands in the function's log, while a wrong encryption comes back 201 and says nothing —
// the push service is satisfied, the phone cannot read it, and nothing anywhere is written down.
const RFC8291 = {
  plaintext: "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  // published in the RFC itself, which is what makes the example reproducible; not a key of ours
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  // the 86-octet header and the ciphertext, which §5 shows concatenated as the body
  header:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  ciphertext: "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ",
  record:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** The example's own sender key pair, in place of the fresh one a real send generates. */
const rfcEphemeral = async (): Promise<CryptoKeyPair> => {
  const point = toBytes(RFC8291.asPublic);
  return {
    privateKey: await crypto.subtle.importKey(
      "jwk",
      {
        kty: "EC",
        crv: "P-256",
        x: toB64url(point.slice(1, 33)),
        y: toB64url(point.slice(33)),
        d: RFC8291.asPrivate,
      },
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    ),
    publicKey: await crypto.subtle.importKey("raw", point, { name: "ECDH", namedCurve: "P-256" }, true, []),
  };
};

describe("the example in RFC 8291", () => {
  it("is reproduced byte for byte, given the example's own sender key and salt", async () => {
    const body = await encryptPayload(
      { endpoint: ENDPOINT, p256dh: RFC8291.uaPublic, auth: RFC8291.authSecret },
      toBytes(RFC8291.plaintext),
      { ephemeral: await rfcEphemeral(), salt: toBytes(RFC8291.salt) },
    );

    // the header on its own first, so a framing mistake reads differently from a crypto one
    expect(toB64url(body.slice(0, 86))).toBe(RFC8291.header);
    expect(toB64url(body.slice(86))).toBe(RFC8291.ciphertext);
    expect(toB64url(body)).toBe(RFC8291.record);
    // The example's own Content-Length of 145 is one more than the record it shows; the record is
    // what the push service reads, so the bytes are counted here rather than taken from the header.
    expect(body.length).toBe(toBytes(RFC8291.record).length);
    expect(body.length).toBe(86 + toBytes(RFC8291.plaintext).length + 1 + 16);
  });
});

describe("which reminders may still go out", () => {
  const now = new Date("2026-12-17T08:30:00-05:00");

  it("sends one whose moment has only just passed", () => {
    expect(isTooLate(new Date(now.getTime() - 9 * MINUTE), now)).toBe(false);
    expect(isTooLate(new Date(now.getTime() - 59_000 - 9 * MINUTE), now)).toBe(false);
    expect(isTooLate(now, now)).toBe(false);
  });

  it("drops one more than ten minutes late, rather than delivering it hours later", () => {
    // JP's call 5: a late reminder is worse than none. The boundary is exact, so a window widened
    // or narrowed by a minute shows up here.
    expect(LATE_WINDOW_MINUTES).toBe(10);
    expect(isTooLate(new Date(now.getTime() - 10 * MINUTE), now)).toBe(true);
    expect(isTooLate(new Date(now.getTime() - 60 * MINUTE), now)).toBe(true);
  });
});

describe("what a push service's answer means", () => {
  it("treats 404 and 410 as an endpoint that is gone for good", () => {
    expect(isGone(404)).toBe(true);
    expect(isGone(410)).toBe(true);
  });

  it("keeps the subscription for anything else, including a refusal worth retrying", () => {
    // 429 and 503 are this push service being busy; deleting the device over one would lose every
    // reminder it has, and the row can only be deleted here (the client's RLS cannot see it).
    for (const status of [200, 201, 202, 400, 401, 403, 413, 429, 500, 503]) expect(isGone(status)).toBe(false);
  });
});

describe("the push a device receives", () => {
  it("carries the title, body and block the server chose, readable only by that device", async () => {
    const device = await fakeDevice();
    const vapid = await fakeVapid();
    const keys = await importVapidKeys(vapid.publicKey, vapid.privateKey);
    const net = capturingFetch();
    const payload: ReminderPayload = { title: "Rest", body: "Rest starts in 25 minutes", blockId: "b-1" };

    await sendWebPush(device.subscription, payload, { keys, subject: "mailto:aide@rebalanceweek.com" }, {
      fetch: net.fetch,
      now: () => new Date(),
    });

    expect(net.calls).toHaveLength(1);
    expect(net.calls[0].url).toBe(ENDPOINT);
    const body = net.calls[0].body;
    expect(new TextDecoder().decode(body)).not.toContain("Rest"); // it left encrypted, not in the clear
    expect(JSON.parse(await readAsTheDeviceWould(body, device))).toEqual(payload);
  });

  it("cannot be opened by a device that is not the one it was sent to", async () => {
    // the ECDH secret is the subscription's own: another device's keys must not unwrap it
    const device = await fakeDevice();
    const other = await fakeDevice();
    const vapid = await fakeVapid();
    const keys = await importVapidKeys(vapid.publicKey, vapid.privateKey);
    const net = capturingFetch();

    await sendWebPush(
      device.subscription,
      { title: "Rest", body: "Rest starts now", blockId: "b-1" },
      { keys, subject: "mailto:aide@rebalanceweek.com" },
      { fetch: net.fetch, now: () => new Date() },
    );

    await expect(readAsTheDeviceWould(net.calls[0].body, other)).rejects.toThrow();
  });

  it("is framed the way the aes128gcm content encoding says", async () => {
    // salt(16) | record size(4) | key id length(1) | the server's ephemeral public key | ciphertext
    const { calls } = await send({ title: "Rest", body: "Rest starts now", blockId: "b-1" });
    const body = calls[0].body;
    const plaintext = JSON.stringify({ title: "Rest", body: "Rest starts now", blockId: "b-1" });

    expect(new DataView(body.buffer, body.byteOffset).getUint32(16)).toBe(RECORD_SIZE);
    expect(body[20]).toBe(65); // an uncompressed P-256 point
    expect(body[21]).toBe(4); // ...which is what an uncompressed point starts with
    expect(body.length).toBe(21 + 65 + plaintext.length + 1 + 16); // + the delimiter and the GCM tag
    expect(body.length).toBeLessThanOrEqual(RECORD_SIZE);
    expect(calls[0].headers.get("Content-Encoding")).toBe("aes128gcm");
  });

  it("tells the push service to hold it no longer than we would accept it late", async () => {
    const { calls } = await send({ title: "Rest", body: "Rest starts now", blockId: "b-1" });
    expect(calls[0].headers.get("TTL")).toBe(String(LATE_WINDOW_MINUTES * 60));
    expect(TTL_SECONDS).toBe(600);
  });

  it("gives back the push service's own answer, unchanged", async () => {
    for (const status of [201, 410, 429]) {
      const { status: got } = await send({ title: "Rest", body: "b", blockId: "b-1" }, { status });
      expect(got).toBe(status);
    }
  });
});

describe("the VAPID signature a push service checks", () => {
  const payload: ReminderPayload = { title: "Rest", body: "Rest starts now", blockId: "b-1" };

  it("is signed by the private key, for that push service's origin only", async () => {
    const now = new Date("2026-12-17T08:30:00-05:00");
    const { calls, verifyKey } = await send(payload, { now });

    const auth = calls[0].headers.get("Authorization") ?? "";
    const t = /\bt=([\w-]+\.[\w-]+\.[\w-]+)/.exec(auth)?.[1];
    const k = /\bk=([\w-]+)/.exec(auth)?.[1];
    expect(auth.startsWith("vapid ")).toBe(true);
    expect(t).toBeTruthy();
    expect(k).toBeTruthy();

    const [header, claims, signature] = t!.split(".");
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifyKey,
      toBytes(signature),
      utf8(`${header}.${claims}`),
    );
    expect(ok, "the push service verifies this signature with the k= key").toBe(true);
    expect(JSON.parse(new TextDecoder().decode(toBytes(header)))).toEqual({ typ: "JWT", alg: "ES256" });

    const body = JSON.parse(new TextDecoder().decode(toBytes(claims)));
    // the audience is the push service, not our own site: a token made for the wrong origin is
    // refused with 401 and nothing ever arrives
    expect(body.aud).toBe("https://push.example.net");
    expect(body.sub).toBe("mailto:aide@rebalanceweek.com");
    expect(body.exp).toBeGreaterThan(now.getTime() / 1000);
    expect(body.exp).toBeLessThanOrEqual(now.getTime() / 1000 + 24 * 3600); // the cap every push service applies
  });

  it("sends the key in `k=` as base64url, however it was pasted into the secret", async () => {
    // A key copied as standard base64 — "+/" instead of "-_", and padded — decodes to the same
    // 65 bytes, so every check here passes and it used to go out in `k=` exactly as typed. A push
    // service reads `k=` as base64url and answers 401, with the function's log blaming the key.
    const vapid = await fakeVapid();
    const asPasted = vapid.publicKey.replace(/-/g, "+").replace(/_/g, "/") + "=";
    expect(asPasted).not.toBe(vapid.publicKey); // the padding alone already makes it a different string
    const keys = await importVapidKeys(asPasted, vapid.privateKey);
    const net = capturingFetch();

    await sendWebPush(
      { endpoint: ENDPOINT, p256dh: RFC8291.uaPublic, auth: RFC8291.authSecret },
      payload,
      { keys, subject: "mailto:aide@rebalanceweek.com" },
      { fetch: net.fetch, now: () => new Date() },
    );

    expect(/\bk=([\w-]+)/.exec(net.calls[0].headers.get("Authorization") ?? "")?.[1]).toBe(vapid.publicKey);
  });

  it("refuses a key pair that is not a P-256 pair at all", async () => {
    // a mistyped or truncated secret must stop the run loudly, not send unsigned pushes
    await expect(importVapidKeys("bm90LWEta2V5", "bm90LWEta2V5")).rejects.toThrow(/public key/i);
    const { publicKey } = await fakeVapid();
    await expect(importVapidKeys(publicKey, "c2hvcnQ")).rejects.toThrow(/private key/i);
  });
});

describe("send-reminders/index.ts, read as text (there is no Deno here to run it)", () => {
  it("keeps every key in the environment and none in the repository", () => {
    expect(index).toMatch(/Deno\.env\.get/);
    for (const name of ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "SUPABASE_SERVICE_ROLE_KEY"])
      expect(index, `${name} is read from the environment`).toContain(name);
    // Nothing key-shaped in the sender, or in the SQL JP pastes by hand: the shortest key in play
    // is the 32-byte VAPID private half, which is 43 base64url characters (the public half is 87,
    // a service_role token longer still). A sentence or a URL that long carries spaces, : or /.
    // (a run of letters and digits, so a row of dashes in a comment is not mistaken for one)
    const keyShaped = /(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{43,}/;
    expect(index).not.toMatch(new RegExp(`["']${keyShaped.source}["']`));
    expect(sql).not.toMatch(keyShaped);
  });

  it("asks the database only for reminders that are armed and already due", () => {
    expect(index).toMatch(/\.is\("sent_at", null\)/);
    expect(index).toMatch(/\.lte\("at",/);
  });

  it("deletes a subscription the push service says is gone, and marks the rest sent", () => {
    expect(index).toMatch(/isGone\(/);
    expect(index).toMatch(/from\("push_subscriptions"\)\s*\.delete\(\)/);
    expect(index).toMatch(/from\("reminders"\)\s*\.update\(\{ sent_at/);
  });

  it("marks sent only the reminder it actually dealt with, at the moment it read", () => {
    // Endpoint and block id alone name a row whose moment may have moved while this run was
    // sending: set_reminders re-arms it, and stamping that one sent swallows the next reminder
    // without a trace, which is the one failure this whole feature is built to avoid.
    const mark = index.slice(index.indexOf("const markSent"), index.indexOf("for (const row of rows)"));
    expect(mark).toMatch(/\.eq\("endpoint", row\.endpoint\)/);
    expect(mark).toMatch(/\.eq\("block_id", row\.block_id\)/);
    expect(mark).toMatch(/\.is\("sent_at", null\)/);
    expect(mark).toMatch(/\.eq\("at", row\.at\)/);
  });

  it("says in the log when a reminder was dropped for being late", () => {
    // in the table a dropped row and a delivered one are both just "sent"
    const drop = index.slice(index.indexOf("if (isTooLate("), index.indexOf("const device ="));
    expect(drop).toMatch(/console\.info\(/);
    expect(drop).toMatch(/hostOf\(row\.endpoint\)/);
  });

  it("is scheduled by a cron line that carries no key of its own", () => {
    // the schedule is commented out in schema.sql on purpose: it takes the service_role key, which
    // JP fills in from docs/REMINDERS_SETUP.md and which must never be committed
    const cron = sql.slice(sql.indexOf("select cron.schedule("));
    expect(cron).toContain("'* * * * *'");
    expect(cron).toContain("/functions/v1/send-reminders");
    expect(cron).toContain("YOUR_SERVICE_ROLE_KEY");
    // and it stays commented out: a pasted schema must not try to schedule anything by itself
    const live = sql
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(live).not.toMatch(/cron\.schedule|net\.http_post/);
  });

  it("has an index to scan the armed, due rows with", () => {
    expect(sql).toMatch(/create index if not exists[^;]*on public\.reminders \(at\)\s*where sent_at is null/i);
  });
});
