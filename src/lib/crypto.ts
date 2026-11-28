// AES-GCM with a PBKDF2-derived key. Key is non-extractable and lives only in memory.
const ITERATIONS = 310_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n));
}

export async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

export async function seal(key: CryptoKey, bytes: Uint8Array<ArrayBuffer>): Promise<Sealed> {
  const iv = randomBytes(12);
  return { iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes) };
}

export async function open(key: CryptoKey, s: Sealed): Promise<Uint8Array<ArrayBuffer>> {
  // Throws on wrong key or tampered data.
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: s.iv }, key, s.data));
}

export const sealJSON = (key: CryptoKey, v: unknown) => seal(key, enc.encode(JSON.stringify(v)));
export const openJSON = async <T>(key: CryptoKey, s: Sealed): Promise<T> => JSON.parse(dec.decode(await open(key, s)));

/** Decrypt with the old key and encrypt with the new one. Throws (changing nothing) if any record fails. */
export async function reencrypt(records: Map<string, Sealed>, oldKey: CryptoKey, newKey: CryptoKey): Promise<Map<string, Sealed>> {
  const out = new Map<string, Sealed>();
  for (const [id, s] of records) out.set(id, await seal(newKey, await open(oldKey, s)));
  return out;
}
