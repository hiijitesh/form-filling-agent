import { useEffect, useState } from "react";
import { PROVIDERS, listModels, complete, type ProviderId } from "../llm/providers";
import type { LLMSettings } from "../llm";
import { ConfirmButton } from "./ConfirmButton";
import { changePassphrase, exportVault, putCache, getJSON, importVault, putJSON, wipeVault } from "../lib/vault";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_SETTINGS: LLMSettings = { order: ["gemini"], providers: { gemini: { apiKey: "", model: DEFAULT_GEMINI_MODEL } } };

/** Saved settings, with the default Gemini model filled in where none was picked (also for older saved settings). */
export async function loadSettings(vkey: CryptoKey): Promise<LLMSettings> {
  const s = await getJSON(vkey, "settings", DEFAULT_SETTINGS);
  const g = s.providers.gemini;
  if (!g?.model) s.providers.gemini = { apiKey: g?.apiKey ?? "", model: DEFAULT_GEMINI_MODEL };
  return s;
}

export function SettingsTab({ vkey, onLock }: { vkey: CryptoKey; onLock: () => void }) {
  const [s, setS] = useState<LLMSettings | null>(null);
  const [models, setModels] = useState<Partial<Record<ProviderId, string[]>>>({});
  const [status, setStatus] = useState<Partial<Record<ProviderId, string>>>({});
  const [msg, setMsg] = useState("");
  useEffect(() => void loadSettings(vkey).then(setS), [vkey]);
  if (!s) return null;

  const save = async (next: LLMSettings) => {
    setS(next);
    await putJSON(vkey, "settings", next);
  };
  const setCfg = (id: ProviderId, patch: Partial<{ apiKey: string; model: string }>) =>
    save({ ...s, providers: { ...s.providers, [id]: { apiKey: "", model: "", ...s.providers[id], ...patch } } });
  const toggle = (id: ProviderId, on: boolean) => save({ ...s, order: on ? [...s.order, id] : s.order.filter((x) => x !== id) });
  const move = (id: ProviderId, dir: -1 | 1) => {
    const o = [...s.order];
    const i = o.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    save({ ...s, order: o });
  };

  async function load(id: ProviderId) {
    setStatus({ ...status, [id]: "Loading models…" });
    try {
      const m = await listModels(id, s!.providers[id]?.apiKey ?? "");
      setModels({ ...models, [id]: m });
      setStatus({ ...status, [id]: `${m.length} models` });
    } catch (e) {
      setStatus({ ...status, [id]: `Error: ${(e as Error).message}` });
    }
  }

  async function test(id: ProviderId) {
    setStatus({ ...status, [id]: "Testing…" });
    try {
      const schema = { type: "object", additionalProperties: false, required: ["ok"], properties: { ok: { type: "boolean" } } };
      const r = await complete(id, s!.providers[id]!, "Reply with ok=true.", "ping", schema);
      setStatus({ ...status, [id]: JSON.parse(r).ok ? "Connected ✓" : `Unexpected: ${r}` });
    } catch (e) {
      setStatus({ ...status, [id]: `Error: ${(e as Error).message}` });
    }
  }

  return (
    <>
      <h2 className="mt-3.5 mb-1.5 text-[17px] font-semibold">AI providers</h2>
      <p className="text-[13px] text-muted">
        Only form labels and field names are sent to the AI — never your details or documents. Keys are stored encrypted. Enabled
        providers are tried top to bottom.
      </p>
      {PROVIDERS.map(({ id, label }) => {
        const cfg = s.providers[id];
        const on = s.order.includes(id);
        const list = models[id] ?? (cfg?.model ? [cfg.model] : []);
        return (
          <div className="card" key={id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="m-0 flex items-center gap-1.5 font-semibold text-fg">
                <input type="checkbox" checked={on} onChange={(e) => toggle(id, e.target.checked)} /> {label}
                {on && <span className="text-[13px] text-muted"> · #{s.order.indexOf(id) + 1}</span>}
              </label>
              {on && (
                <span>
                  <button className="btn-secondary" aria-label={`Move ${label} up`} onClick={() => move(id, -1)}>↑</button>{" "}
                  <button className="btn-secondary" aria-label={`Move ${label} down`} onClick={() => move(id, 1)}>↓</button>
                </span>
              )}
            </div>
            <label htmlFor={`key-${id}`}>API key</label>
            <input id={`key-${id}`} type="password" value={cfg?.apiKey ?? ""} onChange={(e) => setCfg(id, { apiKey: e.target.value.trim() })} />
            <label htmlFor={`model-${id}`}>Model</label>
            <div className="flex flex-wrap items-center gap-2">
              <select id={`model-${id}`} className="flex-1" value={cfg?.model ?? ""} onChange={(e) => setCfg(id, { model: e.target.value })}>
                <option value="">— load models first —</option>
                {list.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
              <button className="btn-secondary" disabled={!cfg?.apiKey} onClick={() => load(id)}>Load</button>
              <button className="btn-secondary" disabled={!cfg?.apiKey || !cfg?.model} onClick={() => test(id)}>Test</button>
            </div>
            {status[id] && <p className="text-[13px] text-muted" role="status">{status[id]}</p>}
          </div>
        );
      })}

      <SavedLogins vkey={vkey} />

      <ChangePassphrase onDone={onLock} />

      <h2 className="mt-3.5 mb-1.5 text-[17px] font-semibold">Data</h2>
      <div className="my-2.5 flex flex-wrap items-center gap-2">
        <button
          className="btn-secondary"
          onClick={async () => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([await exportVault()], { type: "application/json" }));
            a.download = `examfill-backup-${new Date().toISOString().slice(0, 10)}.json`;
            await putCache("lastBackupAt", new Date().toISOString());
            a.click();
          }}
        >
          Export encrypted backup
        </button>
        <label className="btn-secondary m-0 text-accent">
          Import backup{" "}
          <input
            type="file"
            accept="application/json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                await importVault(await f.text());
                onLock(); // backup has its own passphrase
              } catch (err) {
                setMsg(String(err));
              }
            }}
          />
        </label>
        <button className="btn-secondary" onClick={onLock}>Lock</button>
        <ConfirmButton
          label="Wipe all data"
          warning="This deletes ALL saved details, documents and API keys from this browser."
          onConfirm={async () => (await wipeVault(), onLock())}
        />
      </div>
      {msg && <p className="text-bad">{msg}</p>}
    </>
  );
}

function ChangePassphrase({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (next.length < 8) return setErr("Use at least 8 characters.");
    if (next !== confirm) return setErr("New passphrases do not match.");
    if (next === cur) return setErr("New passphrase is the same as the current one.");
    setBusy(true);
    try {
      if (!(await changePassphrase(cur, next))) return setErr("Current passphrase is wrong.");
      onDone(); // re-lock so the user unlocks once with the new passphrase
    } catch (e) {
      setErr(`Could not change passphrase, nothing was changed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2 className="mt-3.5 mb-1.5 text-[17px] font-semibold">Passphrase</h2>
      {!open ? (
        <button className="btn-secondary" onClick={() => setOpen(true)}>Change passphrase</button>
      ) : (
        <form className="card" onSubmit={submit}>
          <label htmlFor="pp-cur" className="mt-0">Current passphrase</label>
          <input id="pp-cur" type="password" autoFocus value={cur} onChange={(e) => setCur(e.target.value)} />
          <label htmlFor="pp-new">New passphrase</label>
          <input id="pp-new" type="password" value={next} onChange={(e) => setNext(e.target.value)} />
          <label htmlFor="pp-confirm">Confirm new passphrase</label>
          <input id="pp-confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <p className="mt-2 text-[13px] text-muted">Backups exported earlier still open only with the old passphrase. Export a new backup after changing it.</p>
          {err && <p className="text-bad" role="alert">{err}</p>}
          <div className="my-2.5 flex flex-wrap items-center gap-2">
            <button className="btn-primary" disabled={busy}>{busy ? "Re-encrypting…" : "Change passphrase"}</button>
            <button type="button" className="btn-secondary" onClick={() => (setOpen(false), setCur(""), setNext(""), setConfirm(""), setErr(""))}>Cancel</button>
          </div>
        </form>
      )}
    </>
  );
}

function SavedLogins({ vkey }: { vkey: CryptoKey }) {
  const [logins, setLogins] = useState<Record<string, { username: string; password: string; savedAt: string }> | null>(null);
  const [shown, setShown] = useState("");
  useEffect(() => void getJSON(vkey, "logins", {}).then(setLogins), [vkey]);
  if (!logins) return null;
  const hosts = Object.keys(logins).sort();
  const remove = async (h: string) => {
    const next = { ...logins };
    delete next[h];
    await putJSON(vkey, "logins", next);
    setLogins(next);
  };
  return (
    <>
      <h2 className="mt-3.5 mb-1.5 text-[17px] font-semibold">Saved portal passwords</h2>
      {!hosts.length && <p className="text-[13px] text-muted">None yet. Passwords generated on registration pages are kept here.</p>}
      {hosts.map((h) => (
        <div className="card" key={h}>
          <div className="font-semibold">{h}</div>
          <div className="text-[13px] text-muted">
            {logins[h].username || "(no username)"} · {new Date(logins[h].savedAt).toLocaleDateString()}
          </div>
          {shown === h && <code className="block break-all">{logins[h].password}</code>}
          <div className="mt-1.5 flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => navigator.clipboard.writeText(logins[h].password)}>Copy</button>
            <button className="btn-secondary" onClick={() => setShown(shown === h ? "" : h)}>{shown === h ? "Hide" : "Show"}</button>
            <ConfirmButton label="Remove" warning={`Delete the saved password for ${h}? Make sure it is saved elsewhere.`} onConfirm={() => remove(h)} />
          </div>
        </div>
      ))}
    </>
  );
}
