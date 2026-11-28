import { useEffect, useState } from "react";
import { getCache, unlock, vaultExists, wipeVault } from "../lib/vault";
import { ProfileTab } from "./ProfileTab";
import { DocsTab } from "./DocsTab";
import { FillTab } from "./FillTab";
import { SettingsTab } from "./SettingsTab";
import { ConfirmButton } from "./ConfirmButton";

const TABS = ["Fill page", "Profile", "Documents", "Settings"] as const;
type Tab = (typeof TABS)[number];

export function App() {
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [tab, setTab] = useState<Tab>("Profile");
  const [backupAt, setBackupAt] = useState<string | null | undefined>(undefined);
  useEffect(() => void (key && getCache<string>("lastBackupAt").then((v) => setBackupAt(v ?? null))), [key, tab]);
  if (!key) return <Unlock onKey={setKey} />;
  const staleBackup = backupAt === null || (!!backupAt && Date.now() - Date.parse(backupAt) > 14 * 864e5);
  return (
    <>
      <nav className="sticky top-0 z-10 flex gap-1 border-b border-line bg-bg px-4 pt-2">
        {TABS.map((t) => (
          <button
            key={t}
            aria-current={t === tab ? "page" : undefined}
            onClick={() => setTab(t)}
            className="cursor-pointer border-b-2 border-transparent px-2.5 py-2 text-muted aria-[current=page]:border-accent aria-[current=page]:text-fg"
          >
            {t}
          </button>
        ))}
      </nav>
      {staleBackup && (
        <div role="status" className="mx-4 mt-3 border-l-3 border-warn bg-card px-2.5 py-1.5 text-[13px]">
          {backupAt ? "Last backup was over 2 weeks ago." : "No backup yet."} Removing the extension deletes all saved data.{" "}
          <button className="cursor-pointer text-accent underline" onClick={() => setTab("Settings")}>Export a backup</button>
        </div>
      )}
      <main className="px-4 pt-3 pb-10">
        {tab === "Fill page" && <FillTab vkey={key} />}
        {tab === "Profile" && <ProfileTab vkey={key} />}
        {tab === "Documents" && <DocsTab vkey={key} />}
        {tab === "Settings" && <SettingsTab vkey={key} onLock={() => setKey(null)} />}
      </main>
    </>
  );
}

function Unlock({ onKey }: { onKey: (k: CryptoKey) => void }) {
  const [exists, setExists] = useState<boolean | null>(null);
  const [pass, setPass] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => void vaultExists().then(setExists), []);
  if (exists === null) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!exists && pass.length < 8) return setErr("Use at least 8 characters.");
    if (!exists && pass !== confirm) return setErr("Passphrases do not match.");
    setBusy(true);
    const k = await unlock(pass);
    setBusy(false);
    if (k) onKey(k);
    else setErr("Wrong passphrase.");
  }

  return (
    <main className="px-4 pt-3 pb-10">
      <div className="mt-3.5 mb-1.5 flex items-center gap-2.5">
        <img src="/icons/icon-48.png" alt="" width={40} height={40} />
        <h2 className="m-0 text-[17px] font-semibold">ExamFill</h2>
      </div>
      <p className="text-[13px] text-muted">
        {exists
          ? "Enter your passphrase to unlock your saved details."
          : "Create a passphrase. Your details and documents are encrypted with it and stay on this computer. There is no way to recover it if forgotten."}
      </p>
      <form onSubmit={submit}>
        <label htmlFor="pass">Passphrase</label>
        <input id="pass" type="password" autoFocus value={pass} onChange={(e) => setPass(e.target.value)} />
        {!exists && (
          <>
            <label htmlFor="confirm">Confirm passphrase</label>
            <input id="confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </>
        )}
        {err && <p className="text-bad" role="alert">{err}</p>}
        <div className="my-2.5 flex flex-wrap items-center gap-2">
          <button className="btn-primary" disabled={busy}>{busy ? "Working…" : exists ? "Unlock" : "Create vault"}</button>
          {exists && (
            <ConfirmButton
              label="Forgot? Reset"
              warning="This deletes ALL saved details, documents and API keys."
              onConfirm={async () => (await wipeVault(), setExists(false))}
            />
          )}
        </div>
      </form>
    </main>
  );
}
