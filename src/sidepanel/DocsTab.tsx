import { useEffect, useState } from "react";
import { DOC_TYPES } from "../lib/profile";
import { deleteDoc, getDoc, getJSON, putDoc, type StoredDoc } from "../lib/vault";

const MAX_MB = 10;

export function DocsTab({ vkey }: { vkey: CryptoKey }) {
  const [index, setIndex] = useState<Record<string, StoredDoc>>({});
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");

  async function reload() {
    const idx = await getJSON<Record<string, StoredDoc>>(vkey, "docIndex", {});
    setIndex(idx);
    const p: Record<string, string> = {};
    for (const [id, d] of Object.entries(idx)) {
      if (!d.type.startsWith("image/")) continue;
      const b = await getDoc(vkey, id);
      if (b) p[id] = URL.createObjectURL(b);
    }
    setPreviews((old) => (Object.values(old).forEach(URL.revokeObjectURL), p));
  }
  useEffect(() => void reload(), [vkey]);

  async function upload(id: string, file: File | undefined) {
    setErr("");
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) return setErr(`${file.name} is over ${MAX_MB} MB.`);
    if (!/^image\/|application\/pdf/.test(file.type)) return setErr("Use JPG, PNG or PDF.");
    await putDoc(vkey, id, file, file.name);
    await reload();
  }

  return (
    <>
      <p className="text-[13px] text-muted">Upload high-quality originals once. ExamFill resizes and compresses a copy to each portal's limits when filling.</p>
      {err && <p className="text-bad" role="alert">{err}</p>}
      {DOC_TYPES.map((d) => {
        const stored = index[d.id];
        return (
          <div className="card" key={d.id}>
            <label htmlFor={`doc-${d.id}`} className="mt-0 font-semibold text-fg">{d.label}</label>
            {stored ? (
              <div className="my-2.5 flex flex-wrap items-center gap-2">
                <span className="text-[13px] text-muted">
                  {stored.name} · {Math.round(stored.size / 1024)} KB
                  {stored.uploadedAt && ` · uploaded ${new Date(stored.uploadedAt).toLocaleDateString()}`}
                </span>
                {d.id === "ewsCert" && stored.uploadedAt && Date.now() - Date.parse(stored.uploadedAt) > 365 * 864e5 && (
                  <span className="text-[13px] text-warn">Over a year old — EWS certificates must be from the current financial year.</span>
                )}
                {stored && <button className="btn-secondary" onClick={() => document.getElementById(`doc-${d.id}-replace`)?.click()}>Replace</button>}
                <input id={`doc-${d.id}-replace`} type="file" hidden accept={d.image ? "image/*" : "image/*,application/pdf"} onChange={(e) => upload(d.id, e.target.files?.[0])} />
                <button className="btn-secondary" onClick={async () => (await deleteDoc(vkey, d.id), reload())}>Remove</button>
              </div>
            ) : (
              <input id={`doc-${d.id}`} type="file" accept={d.image ? "image/*" : "image/*,application/pdf"} onChange={(e) => upload(d.id, e.target.files?.[0])} />
            )}
            {previews[d.id] && <img className="mt-1.5 block max-h-30 max-w-30 rounded border border-line" src={previews[d.id]} alt={`${d.label} preview`} />}
          </div>
        );
      })}
    </>
  );
}
