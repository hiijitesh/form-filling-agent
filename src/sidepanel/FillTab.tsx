import { useState } from "react";
import { ALL_FIELDS, DOC_TYPES, resolveValue, type Profile } from "../lib/profile";
import { TRANSFORMS, applyTransform, dateFormatFromHint, generatePassword, type Transform } from "../lib/transforms";
import type { FillItem, FillResult, FormField } from "../lib/types";
import { getCache, getDoc, getJSON, putCache, putJSON, type StoredDoc } from "../lib/vault";
import { fitImage, blobToDataURL, type UploadSpec } from "../lib/image";
import { parseSpecText, specFor } from "../lib/specs";
import { mapFields, parseUploadSpec, type LLMSettings } from "../llm";
import type { FieldMapping } from "../llm/schema";
import { loadSettings } from "./SettingsTab";

const LOW = 0.7;
const PASSWORD_KEY = "__password";

export interface SavedLogin {
  username: string;
  password: string;
  savedAt: string;
}

interface Row {
  field: FormField;
  key: string; // "" = not mapped
  transform: Transform;
  confidence: number;
  reason: string;
  override?: string; // user-typed value
  checked: boolean;
  spec?: UploadSpec | null;
  result?: FillResult;
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) throw new Error("Open an exam portal form page in this tab first.");
  return tab as chrome.tabs.Tab & { id: number; url: string };
}

async function send<T>(tabId: number, msg: unknown): Promise<T> {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    throw new Error("Can't reach this page. Reload the page and try again.");
  }
}

async function cacheKey(url: URL, fields: FormField[]) {
  const sig = `${url.host}${url.pathname}|${fields.map((f) => f.selector).sort().join(",")}`;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sig)));
  return `map:${Array.from(hash.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const DATE_KEYS = new Set(ALL_FIELDS.filter((f) => f.type === "date").map((f) => f.key));

/** Safety net when the AI leaves a date unformatted: text boxes on Indian portals want the label's format, else DD/MM/YYYY. */
function fixDateTransform(field: FormField, key: string, t: Transform): Transform {
  if (!DATE_KEYS.has(key) || field.kind === "date" || field.kind === "select" || t !== "none") return t;
  return dateFormatFromHint(`${field.label} ${field.placeholder}`) ?? "date:DD/MM/YYYY";
}

const KEY_OPTIONS = [
  ...ALL_FIELDS.map((f) => ({ key: f.key, label: f.label })),
  ...DOC_TYPES.map((d) => ({ key: `doc.${d.id}`, label: `📎 ${d.label}` })),
];

export function FillTab({ vkey }: { vkey: CryptoKey }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [profile, setProfile] = useState<Profile>({});
  const [docs, setDocs] = useState<Record<string, StoredDoc>>({});
  const [ctx, setCtx] = useState<{ tabId: number; url: URL; cacheId: string } | null>(null);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState("");
  const [showPw, setShowPw] = useState(false);

  const valueOf = (r: Row) => r.key === PASSWORD_KEY ? r.override ?? "" : r.override ?? (r.key && !r.key.startsWith("doc.") ? applyTransform(resolveValue(profile, r.key), r.transform) : "");
  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function scan(ignoreCache = false) {
    setErr("");
    setBusy(true);
    setRows([]);
    try {
      const tab = await activeTab();
      const url = new URL(tab.url);
      const fields = await send<FormField[]>(tab.id, { type: "snapshot" });
      if (!fields.length) throw new Error("No fillable fields found on this page.");
      const [p, idx, settings, logins] = await Promise.all([
        getJSON<Profile>(vkey, "profile", {}),
        getJSON<Record<string, StoredDoc>>(vkey, "docIndex", {}),
        loadSettings(vkey),
        getJSON<Record<string, SavedLogin>>(vkey, "logins", {}),
      ]);
      // Password boxes never go to the AI. Reuse this site's saved password, else generate one for all boxes (password + confirm).
      const pwFields = fields.filter((f) => f.kind === "password");
      const aiFields = fields.filter((f) => f.kind !== "password");
      const saved = logins[url.hostname];
      const password = saved?.password ?? generatePassword(Math.min(...pwFields.map((f) => f.maxLength ?? 12)));
      setUsername(saved?.username || p["contact.email"] || p["contact.mobile"] || "");
      setShowPw(false);
      setProfile(p);
      setDocs(idx);
      const cacheId = await cacheKey(url, fields);
      setCtx({ tabId: tab.id, url, cacheId });

      let mappings = ignoreCache ? undefined : await getCache<FieldMapping[]>(cacheId);
      if (!aiFields.length) mappings = [];
      if (mappings) setStatus(`${fields.length} fields · mapping from saved match (no AI call)`);
      else {
        setStatus(`${fields.length} fields found · asking AI (labels only)…`);
        const r = await mapFields(settings, aiFields);
        mappings = r.value;
        setStatus(`${fields.length} fields · mapped by ${r.provider} (${r.model})`);
      }
      const byId = new Map(mappings.map((m) => [m.selector, m]));
      setRows(
        fields.map((field) => {
          if (field.kind === "password")
            return {
              field,
              key: PASSWORD_KEY,
              transform: "none" as Transform,
              confidence: 1,
              reason: saved ? `Your saved password for ${url.hostname}` : "New strong password, same in every password box",
              override: password,
              checked: true,
            };
          const m = byId.get(field.selector);
          const key = m?.profileKey && KEY_OPTIONS.some((o) => o.key === m.profileKey) ? m.profileKey : "";
          const isDoc = key.startsWith("doc.");
          const hasValue = isDoc ? !!idx[key.slice(4)] : !!resolveValue(p, key);
          const spec = isDoc ? specFor(url.hostname, key.slice(4)) ?? parseSpecText(field.help) : undefined;
          return {
            field,
            key,
            transform: fixDateTransform(field, key, m?.transform ?? "none"),
            confidence: m?.confidence ?? 0,
            reason: m?.reason ?? "",
            spec,
            checked: !!key && hasValue && (m?.confidence ?? 0) >= LOW,
          };
        }),
      );
    } catch (e) {
      setErr((e as Error).message);
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  async function aiSpec(i: number) {
    try {
      const settings = await loadSettings(vkey);
      const r = await parseUploadSpec(settings, rows[i].field.help);
      patch(i, { spec: r.value });
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function fill() {
    if (!ctx) return;
    setErr("");
    setBusy(true);
    try {
      const items: FillItem[] = [];
      for (const r of rows) {
        if (!r.checked) continue;
        if (r.key.startsWith("doc.")) {
          const id = r.key.slice(4);
          const original = await getDoc(vkey, id);
          if (!original) continue;
          const out = r.spec ? await fitImage(original, r.spec) : original;
          const ext = out.type === "application/pdf" ? "pdf" : out.type === "image/png" ? "png" : "jpg";
          items.push({ selector: r.field.selector, kind: "file", dataUrl: await blobToDataURL(out), filename: `${id}.${ext}` });
        } else {
          const value = valueOf(r);
          if (value) items.push({ selector: r.field.selector, kind: "value", value });
        }
      }
      const results = await send<FillResult[]>(ctx.tabId, { type: "fill", items });
      const bySel = new Map(results.map((x) => [x.selector, x]));
      setRows((rs) => rs.map((r) => ({ ...r, result: bySel.get(r.field.selector) })));
      const ok = results.filter((x) => x.ok).length;
      let pwNote = "";
      const pwRow = rows.find((r) => r.key === PASSWORD_KEY && r.checked && bySel.get(r.field.selector)?.ok);
      if (pwRow) pwNote = await savePassword(ctx.url.hostname, valueOf(pwRow));
      setStatus(`Filled ${ok}/${results.length}.${pwNote} Check the page, then click Save/Next yourself.`);
      // Remember the user-confirmed mapping (keys + transforms only, no values).
      const confirmed: FieldMapping[] = rows.filter((r) => r.key !== PASSWORD_KEY).map((r) => ({
        selector: r.field.selector,
        profileKey: r.key || null,
        transform: r.transform,
        confidence: r.checked ? 1 : r.confidence,
        reason: r.checked ? "confirmed by you" : r.reason,
      }));
      await putCache(ctx.cacheId, confirmed);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Keep the password in 3 places so the account is never lost: vault, clipboard, Chrome's password manager. */
  async function savePassword(host: string, password: string): Promise<string> {
    const logins = await getJSON<Record<string, SavedLogin>>(vkey, "logins", {});
    logins[host] = { username, password, savedAt: new Date().toISOString() };
    await putJSON(vkey, "logins", logins);
    const notes = [" Password saved in ExamFill"];
    try {
      await navigator.clipboard.writeText(password);
      notes.push("copied to clipboard");
    } catch {
      notes.push("clipboard copy failed — use Copy");
    }
    if (username) {
      const r = await send<{ ok: boolean; note?: string }>(ctx!.tabId, { type: "storeCredential", id: username, password }).catch(() => ({ ok: false }));
      notes.push(r.ok ? "Chrome asked to save it" : "Chrome save not available — save it when Chrome offers after you submit");
    }
    return notes.join(", ") + ".";
  }

  const selected = rows.filter((r) => r.checked).length;
  const needInput = rows.filter((r) => !r.checked && r.field.required).length;

  return (
    <>
      <div className="my-2.5 border-l-3 border-warn bg-card px-2.5 py-1.5 text-[13px]">
        ExamFill never clicks Submit/Save/Pay and never fills CAPTCHA, OTP or payment fields. Wrong details can get your form rejected — check every value.
      </div>
      <div className="my-2.5 flex flex-wrap items-center gap-2">
        <button className="btn-primary" disabled={busy} onClick={() => scan()}>{busy && !rows.length ? "Scanning…" : "Scan this page"}</button>
        {status.includes("saved match") && (
          <button className="btn-secondary" disabled={busy} onClick={() => scan(true)} title="Ignore the remembered matching for this page and ask the AI again">
            Re-match with AI
          </button>
        )}
        {rows.length > 0 && (
          <button className="btn-primary" disabled={busy || !selected} onClick={fill}>
            Fill {selected} selected
          </button>
        )}
      </div>
      {status && <p className="text-[13px] text-muted" role="status">{status}{needInput ? ` · ${needInput} required fields need you` : ""}</p>}
      {err && <p className="whitespace-pre-wrap text-bad" role="alert">{err}</p>}
      {rows.some((r) => r.key === PASSWORD_KEY) && (
        <div className="card">
          <label htmlFor="pw-user" className="mt-0">Username to save the password under (portal login ID, email or mobile)</label>
          <input id="pw-user" value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
      )}

      {rows.map((r, i) => {
        const isDoc = r.key.startsWith("doc.");
        const value = valueOf(r);
        if (r.key === PASSWORD_KEY)
          return (
            <div className="border-b border-line py-2" key={r.field.selector}>
              <label className="m-0 flex items-center gap-1.5 text-fg">
                <input type="checkbox" checked={r.checked} onChange={(e) => patch(i, { checked: e.target.checked })} aria-label={`Fill ${r.field.label}`} />
                <span className="font-semibold">🔑 {r.field.label || "Password"}</span>
              </label>
              <div className="mt-1 flex gap-1.5">
                <input aria-label="Password to fill" type={showPw ? "text" : "password"} value={value} onChange={(e) => setRows((rs) => rs.map((x) => (x.key === PASSWORD_KEY ? { ...x, override: e.target.value } : x)))} />
                <button className="btn-secondary" onClick={() => setShowPw(!showPw)}>{showPw ? "Hide" : "Show"}</button>
                <button className="btn-secondary" onClick={() => setRows((rs) => rs.map((x) => (x.key === PASSWORD_KEY ? { ...x, override: generatePassword(r.field.maxLength) } : x)))}>New</button>
                <button className="btn-secondary" onClick={() => navigator.clipboard.writeText(value)}>Copy</button>
              </div>
              <p className="mt-0.5 text-[13px] text-muted">{r.reason}</p>
              {r.result && <p className={`mt-0.5 ${r.result.ok ? "text-ok" : "text-bad"}`}>{r.result.ok ? "✓ filled" : `✗ not filled — ${r.result.note}`}</p>}
            </div>
          );
        const low = !!r.key && r.confidence < LOW;
        return (
          <div className={`border-b border-line py-2 ${low ? "bg-warn/10" : ""}`} key={r.field.selector}>
            <header className="flex items-center justify-between gap-2">
              <label className="m-0 flex items-center gap-1.5 text-fg">
                <input
                  type="checkbox"
                  checked={r.checked}
                  disabled={!r.key}
                  onChange={(e) => patch(i, { checked: e.target.checked })}
                  aria-label={`Fill ${r.field.label}`}
                />
                <span
                  className="cursor-pointer font-semibold"
                  title="Show on page"
                  onClick={() => ctx && send(ctx.tabId, { type: "highlight", selector: r.field.selector }).catch(() => {})}
                >
                  {r.field.label || r.field.name || "(no label)"}
                  {r.field.required && <span className="text-bad"> *</span>}
                </span>
              </label>
              {r.key && <span className={low ? "text-warn" : "text-[13px] text-muted"}>{Math.round(r.confidence * 100)}%</span>}
            </header>
            <div className="mt-1 grid grid-cols-2 gap-1.5">
              <select aria-label="Profile field" value={r.key} onChange={(e) => patch(i, { key: e.target.value, override: undefined, confidence: 1, spec: e.target.value.startsWith("doc.") ? specFor(ctx!.url.hostname, e.target.value.slice(4)) ?? parseSpecText(r.field.help) : undefined })}>
                <option value="">— skip —</option>
                {KEY_OPTIONS.map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </select>
              {!isDoc && (
                <select aria-label="Format" value={r.transform} onChange={(e) => patch(i, { transform: e.target.value as Transform })}>
                  {TRANSFORMS.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              )}
            </div>
            {isDoc ? (
              <p className="my-1 text-[13px] text-muted">
                {docs[r.key.slice(4)] ? docs[r.key.slice(4)].name : <span className="text-bad">Not uploaded — add it in Documents</span>}
                {" · "}
                {r.spec ? `${r.spec.format.toUpperCase()} ${r.spec.minKB}–${r.spec.maxKB} KB${r.spec.widthPx ? ` · ${r.spec.widthPx}×${r.spec.heightPx}px` : ""}` : "limits unknown (original file used)"}
                {!r.spec && r.field.help && <> · <button className="btn-secondary" onClick={() => aiSpec(i)}>Read limits with AI</button></>}
              </p>
            ) : (
              r.key && (
                <input aria-label="Value to fill" value={value} placeholder="(empty in profile)" onChange={(e) => patch(i, { override: e.target.value })} />
              )
            )}
            {r.reason && <p className="mt-0.5 text-[13px] text-muted">{r.reason}</p>}
            {r.result && <p className={`mt-0.5 ${r.result.ok ? "text-ok" : "text-bad"}`}>{r.result.ok ? "✓ filled" : "✗ not filled"}{r.result.note ? ` — ${r.result.note}` : ""}</p>}
          </div>
        );
      })}
    </>
  );
}
