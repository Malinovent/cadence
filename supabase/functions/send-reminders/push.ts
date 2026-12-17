// The sender's own half: which reminders may still go out, and how one is wrapped for a push
// service. Web Push is two specifications — the payload encryption of RFC 8291 over the aes128gcm
// content encoding of RFC 8188, and the VAPID signature of RFC 8292 — and both are written here on
// Web Crypto alone. No library to pin or trust, no Deno and no database in this file, so `npm test`
// reaches it: src/sync/sendReminders.test.ts signs and encrypts for real and takes the subscribed
// device's side to open it again. index.ts is the glue that only Supabase can run.

/** A late reminder is worse than none (JP's call 5): past this, one is dropped, not delivered. */
export const LATE_WINDOW_MINUTES = 10;

/** How long a push service may hold a reminder: exactly as late as we would still accept it. */
export const TTL_SECONDS = LATE_WINDOW_MINUTES * 60;

/** The one record's size, as the aes128gcm header declares it. Our payloads are a few hundred bytes. */
export const RECORD_SIZE = 4096;

/** The device a reminder belongs to, as `push_subscriptions` stores it. */
export type PushSubscriptionRow = { endpoint: string; p256dh: string; auth: string };

/** What the worker is given (src/sw.push.ts). */
export type ReminderPayload = { title: string; body: string; blockId: string };

export type VapidKeys = { publicKey: string; signingKey: CryptoKey };
export type Vapid = { keys: VapidKeys; subject: string };
export type SendDeps = { fetch: typeof fetch; now: () => Date };

/**
 * The two values a push is otherwise free to choose at random. Only the known-answer test against
 * RFC 8291 §5 passes them; sending never does, and a reused pair would leak the plaintext.
 */
export type EncryptSeed = { ephemeral: CryptoKeyPair; salt: Bytes };

/** Its moment has passed by more than the late window: it is dropped instead of delivered. */
export const isTooLate = (at: Date, now: Date): boolean =>
  at.getTime() <= now.getTime() - LATE_WINDOW_MINUTES * 60_000;

/**
 * This endpoint is gone for good. Nothing else counts: 429 and 503 are a push service being busy,
 * and deleting a device over one would take every reminder it has with it.
 */
export const isGone = (status: number): boolean => status === 404 || status === 410;

// ---- bytes ----

/** Bytes over a buffer of their own, which is what Web Crypto takes. */
export type Bytes = Uint8Array<ArrayBuffer>;

const utf8 = (s: string): Bytes => new TextEncoder().encode(s);

const fromB64url = (s: string): Bytes => {
  const b64 = (s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

const toB64url = (bytes: Bytes): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const join = (...parts: Bytes[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const hmac = async (key: Bytes, data: Bytes): Promise<Bytes> => {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
};

/** HKDF (RFC 5869) for one block of output, which is all aes128gcm asks for. */
const hkdf = async (salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> =>
  (await hmac(await hmac(salt, ikm), join(info, Uint8Array.of(1)))).slice(0, length);

// ---- the payload (RFC 8291 over RFC 8188) ----

/**
 * Wraps `plaintext` so that only the device holding this subscription's private key can read it:
 * a fresh key pair of ours, agreed with the device's public key and salted with its auth secret.
 * `seed` is for the known-answer test alone (see EncryptSeed).
 */
export const encryptPayload = async (
  sub: PushSubscriptionRow,
  plaintext: Bytes,
  seed?: EncryptSeed,
): Promise<Bytes> => {
  const devicePublicRaw = fromB64url(sub.p256dh);
  const authSecret = fromB64url(sub.auth);
  const devicePublic = await crypto.subtle.importKey(
    "raw",
    devicePublicRaw,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ours =
    seed?.ephemeral ??
    ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair);
  const ourPublicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", ours.publicKey));
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: devicePublic }, ours.privateKey, 256),
  );

  // RFC 8291 §3.4: the agreed secret and the device's auth secret make the input keying material,
  // then the salt makes the key and the nonce from it.
  const keyInfo = join(utf8("WebPush: info"), Uint8Array.of(0), devicePublicRaw, ourPublicRaw);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const salt = seed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, join(utf8("Content-Encoding: aes128gcm"), Uint8Array.of(0)), 16);
  const nonce = await hkdf(salt, ikm, join(utf8("Content-Encoding: nonce"), Uint8Array.of(0)), 12);

  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // 0x02 is the delimiter that ends the last record (RFC 8188 §2); we only ever send one.
  const record = join(plaintext, Uint8Array.of(2));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, record));

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE);
  // the aes128gcm header: salt | record size | key id length | our public key | the record
  return join(salt, recordSize, Uint8Array.of(ourPublicRaw.length), ourPublicRaw, ciphertext);
};

// ---- the signature (RFC 8292) ----

/**
 * Turns the base64url pair `npx web-push generate-vapid-keys` prints into a signing key. Throws on
 * anything that is not a P-256 pair, so a mistyped secret stops the run instead of sending nothing.
 */
export const importVapidKeys = async (publicKey: string, privateKey: string): Promise<VapidKeys> => {
  const pub = fromB64url(publicKey);
  if (pub.length !== 65 || pub[0] !== 4)
    throw new Error("VAPID public key is not a 65-byte uncompressed P-256 point");
  const d = fromB64url(privateKey);
  if (d.length !== 32) throw new Error("VAPID private key is not 32 bytes");
  const signingKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: toB64url(pub.slice(1, 33)),
      y: toB64url(pub.slice(33)),
      d: toB64url(d),
      ext: false,
      key_ops: ["sign"],
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  // The decoded point re-encoded, not the string as given: a key pasted with "=" padding or in
  // standard base64 ("+/") passes the checks above and would then go out verbatim in `k=`, which
  // every push service answers with 401.
  return { publicKey: toB64url(pub), signingKey };
};

/**
 * The Authorization header a push service checks. The audience is that service's own origin — a
 * token made for the wrong one is refused with 401 and nothing arrives — and the token is short
 * lived, since every push service caps it at 24 hours.
 */
export const vapidHeader = async (endpoint: string, vapid: Vapid, now: Date): Promise<string> => {
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
    sub: vapid.subject,
  };
  const signed = `${toB64url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })))}.${toB64url(
    utf8(JSON.stringify(claims)),
  )}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, vapid.keys.signingKey, utf8(signed)),
  );
  return `vapid t=${signed}.${toB64url(signature)}, k=${vapid.keys.publicKey}`;
};

/**
 * Sends one reminder to the one device its row names, and gives back the push service's own status
 * so the caller can decide what it means (see isGone). Network failures throw.
 */
export const sendWebPush = async (
  sub: PushSubscriptionRow,
  payload: ReminderPayload,
  vapid: Vapid,
  deps: SendDeps,
): Promise<number> => {
  const body = await encryptPayload(sub, utf8(JSON.stringify(payload)));
  const res = await deps.fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidHeader(sub.endpoint, vapid, deps.now()),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(TTL_SECONDS),
      Urgency: "high", // a reminder is only worth anything at its moment
    },
    body,
  });
  return res.status;
};
