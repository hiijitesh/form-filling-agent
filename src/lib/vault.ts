import { openDB, type IDBPDatabase } from "idb";
import { deriveKey, openJSON, randomBytes, reencrypt, seal, sealJSON, open, type Sealed } from "./crypto";

// Stores: "meta" (salt + verifier), "secure" (encrypted records), "cache" (field mappings: no personal values).
let dbp: Promise<IDBPDatabase> | null = null;
const db = () =>
  (dbp ??= openDB("examfill", 1, {
    upgrade(d) {
      d.createObjectStore("meta");
      d.createObjectStore("secure");
      d.createObjectStore("cache");
    },
  }));

const VERIFIER = "examfill-ok";

export async function vaultExists(): Promise<boolean> {
  return (await (await db()).get("meta", "salt")) !== undefined;
}

/** Create the vault (first run) or unlock it. Returns null on a wrong passphrase. */
export async function unlock(passphrase: string): Promise<CryptoKey | null> {
  const d = await db();
  let salt: Uint8Array<ArrayBuffer> | undefined = await d.get("meta", "salt");
  if (!salt) {
    salt = randomBytes(16);
    const key = await deriveKey(passphrase, salt);
    await d.put("meta", salt, "salt");
    await d.put("meta", await sealJSON(key, VERIFIER), "verifier");
    return key;
  }
  const key = await deriveKey(passphrase, salt);
  try {
    return (await openJSON(key, await d.get("meta", "verifier"))) === VERIFIER ? key : null;
  } catch {
    return null;
  }
}

/**
 * Re-encrypt every record under a new passphrase. All crypto runs first; writes happen in one
 * IndexedDB transaction, so a failure leaves the vault unchanged on the old passphrase.
 */
export async function changePassphrase(current: string, next: string): Promise<CryptoKey | null> {
  const oldKey = await unlock(current);
  if (!oldKey) return null;
  const d = await db();
  const records = new Map<string, Sealed>();
  for (const k of await d.getAllKeys("secure")) records.set(String(k), await d.get("secure", k));
  const salt = randomBytes(16);
  const newKey = await deriveKey(next, salt);
  const updated = await reencrypt(records, oldKey, newKey);
  const verifier = await sealJSON(newKey, VERIFIER);

  const tx = d.transaction(["meta", "secure"], "readwrite");
  const writes: Promise<unknown>[] = [tx.objectStore("meta").put(salt, "salt"), tx.objectStore("meta").put(verifier, "verifier")];
  for (const [id, s] of updated) writes.push(tx.objectStore("secure").put(s, id));
  await Promise.all([...writes, tx.done]);
  return newKey;
}

export async function getJSON<T>(key: CryptoKey, id: string, fallback: T): Promise<T> {
  const s: Sealed | undefined = await (await db()).get("secure", id);
  return s ? openJSON<T>(key, s) : fallback;
}

export async function putJSON(key: CryptoKey, id: string, value: unknown) {
  await (await db()).put("secure", await sealJSON(key, value), id);
}

export interface StoredDoc {
  name: string;
  type: string;
  size: number;
  uploadedAt?: string; // ISO date; missing on docs uploaded before this field existed
}

export async function putDoc(key: CryptoKey, id: string, file: Blob, name: string) {
  const d = await db();
  await d.put("secure", await seal(key, new Uint8Array(await file.arrayBuffer())), `doc:${id}`);
  const index = await getJSON<Record<string, StoredDoc>>(key, "docIndex", {});
  index[id] = { name, type: file.type, size: file.size, uploadedAt: new Date().toISOString() };
  await putJSON(key, "docIndex", index);
}

export async function getDoc(key: CryptoKey, id: string): Promise<Blob | null> {
  const s: Sealed | undefined = await (await db()).get("secure", `doc:${id}`);
  if (!s) return null;
  const index = await getJSON<Record<string, StoredDoc>>(key, "docIndex", {});
  return new Blob([await open(key, s)], { type: index[id]?.type ?? "application/octet-stream" });
}

export async function deleteDoc(key: CryptoKey, id: string) {
  await (await db()).delete("secure", `doc:${id}`);
  const index = await getJSON<Record<string, StoredDoc>>(key, "docIndex", {});
  delete index[id];
  await putJSON(key, "docIndex", index);
}

export const getCache = async <T>(id: string): Promise<T | undefined> => (await db()).get("cache", id);
export const putCache = async (id: string, v: unknown) => (await db()).put("cache", v, id);

/** Export everything still encrypted; restorable only with the same passphrase. */
export async function exportVault(): Promise<string> {
  const d = await db();
  const dump: Record<string, Record<string, unknown>> = {};
  for (const store of ["meta", "secure", "cache"]) {
    dump[store] = {};
    for (const k of await d.getAllKeys(store)) {
      const v = await d.get(store, k);
      dump[store][String(k)] = toPlain(v);
    }
  }
  return JSON.stringify(dump);
}

export async function importVault(json: string) {
  const dump = JSON.parse(json) as Record<string, Record<string, unknown>>;
  if (!dump.meta?.salt || !dump.meta?.verifier) throw new Error("Not an ExamFill backup");
  const d = await db();
  for (const store of ["meta", "secure", "cache"]) {
    await d.clear(store);
    for (const [k, v] of Object.entries(dump[store] ?? {})) await d.put(store, fromPlain(v), k);
  }
}

export async function wipeVault() {
  const d = await db();
  for (const store of ["meta", "secure", "cache"]) await d.clear(store);
}

// Bytes are not JSON-safe; tag them as base64.
function toPlain(v: unknown): unknown {
  if (v instanceof Uint8Array || v instanceof ArrayBuffer) {
    const b = v instanceof Uint8Array ? v : new Uint8Array(v);
    let s = "";
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); // chunked: big docs overflow spread
    return { __b64: btoa(s), ab: v instanceof ArrayBuffer };
  }
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toPlain(x)]));
  return v;
}

function fromPlain(v: unknown): unknown {
  if (v && typeof v === "object" && "__b64" in v) {
    const { __b64, ab } = v as { __b64: string; ab: boolean };
    const b = Uint8Array.from(atob(__b64), (c) => c.charCodeAt(0));
    return ab ? b.buffer : b;
  }
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fromPlain(x)]));
  return v;
}
