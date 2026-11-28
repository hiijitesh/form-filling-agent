import { useState } from "react";
import { ALL_FIELDS, DOC_TYPES, resolveValue, type Profile } from "../lib/profile";
import { TRANSFORMS, applyTransform, type Transform } from "../lib/transforms";
import type { FillItem, FillResult, FormField } from "../lib/types";
import { getCache, getDoc, getJSON, putCache, type StoredDoc } from "../lib/vault";
import { fitImage, blobToDataURL, type UploadSpec } from "../lib/image";
import { parseSpecText, specFor } from "../lib/specs";
import { mapFields, parseUploadSpec, type LLMSettings } from "../llm";
import type { FieldMapping } from "../llm/schema";
import { DEFAULT_SETTINGS } from "./SettingsTab";

const LOW = 0.7;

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

  const valueOf = (r: Row) => r.override ?? (r.key && !r.key.startsWith("doc.") ? applyTransform(resolveValue(profile, r.key), r.transform) : "");
  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function scan() {
    setErr("");
    setBusy(true);
    setRows([]);
    try {
      const tab = await activeTab();
      const url = new URL(tab.url);
      const fields = await send<FormField[]>(tab.id, { type: "snapshot" });
      if (!fields.length) throw new Error("No fillable fields found on this page.");
      const [p, idx, settings] = await Promise.all([
        getJSON<Profile>(vkey, "profile", {}),
        getJSON<Record<string, StoredDoc>>(vkey, "docIndex", {}),
        getJSON<LLMSettings>(vkey, "settings", DEFAULT_SETTINGS),
      ]);
      setProfile(p);
      setDocs(idx);
      const cacheId = await cacheKey(url, fields);
      setCtx({ tabId: tab.id, url, cacheId });

      let mappings = await getCache<FieldMapping[]>(cacheId);
      if (mappings) setStatus(`${fields.length} fields · mapping from saved match (no AI call)`);
      else {
        setStatus(`${fields.length} fields found · asking AI (labels only)…`);
        const r = await mapFields(settings, fields);
        mappings = r.value;
        setStatus(`${fields.length} fields · mapped by ${r.provider} (${r.model})`);
      }
      const byId = new Map(mappings.map((m) => [m.selector, m]));
      setRows(
        fields.map((field) => {
          const m = byId.get(field.selector);
          const key = m?.profileKey && KEY_OPTIONS.some((o) => o.key === m.profileKey) ? m.profileKey : "";
          const isDoc = key.startsWith("doc.");
          const hasValue = isDoc ? !!idx[key.slice(4)] : !!resolveValue(p, key);
          const spec = isDoc ? specFor(url.hostname, key.slice(4)) ?? parseSpecText(field.help) : undefined;
          return {
            field,
            key,
            transform: m?.transform ?? "none",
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
      const settings = await getJSON<LLMSettings>(vkey, "settings", DEFAULT_SETTINGS);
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
      setStatus(`Filled ${ok}/${results.length}. Check the page, then click Save/Next yourself.`);
      // Remember the user-confirmed mapping (keys + transforms only, no values).
      const confirmed: FieldMapping[] = rows.map((r) => ({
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

  const selected = rows.filter((r) => r.checked).length;
  const needInput = rows.filter((r) => !r.checked && r.field.required).length;

  return (
    <>
      <div className="my-2.5 border-l-3 border-warn bg-card px-2.5 py-1.5 text-[13px]">
        ExamFill never clicks Submit/Save/Pay and never fills CAPTCHA, OTP or payment fields. Wrong details can get your form rejected — check every value.
      </div>
      <div className="my-2.5 flex flex-wrap items-center gap-2">
        <button className="btn-primary" disabled={busy} onClick={scan}>{busy && !rows.length ? "Scanning…" : "Scan this page"}</button>
        {rows.length > 0 && (
          <button className="btn-primary" disabled={busy || !selected} onClick={fill}>
            Fill {selected} selected
          </button>
        )}
      </div>
      {status && <p className="text-[13px] text-muted" role="status">{status}{needInput ? ` · ${needInput} required fields need you` : ""}</p>}
      {err && <p className="whitespace-pre-wrap text-bad" role="alert">{err}</p>}

      {rows.map((r, i) => {
        const isDoc = r.key.startsWith("doc.");
        const value = valueOf(r);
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
