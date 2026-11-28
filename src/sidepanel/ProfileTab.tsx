import { useEffect, useState } from "react";
import { SECTIONS, resolveValue, type Profile } from "../lib/profile";
import { getJSON, putJSON } from "../lib/vault";

export function ProfileTab({ vkey }: { vkey: CryptoKey }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [section, setSection] = useState(0);
  const [saved, setSaved] = useState(false);
  useEffect(() => void getJSON<Profile>(vkey, "profile", {}).then(setProfile), [vkey]);
  if (!profile) return null;

  const s = SECTIONS[section];
  const filled = SECTIONS.map((x) => x.fields.filter((f) => profile[f.key]).length);
  const update = (k: string, v: string) => {
    setSaved(false);
    setProfile({ ...profile, [k]: v });
  };
  const save = async () => {
    await putJSON(vkey, "profile", profile);
    setSaved(true);
  };

  return (
    <>
      <label htmlFor="section">Section</label>
      <select id="section" value={section} onChange={(e) => (save(), setSection(Number(e.target.value)))}>
        {SECTIONS.map((x, i) => (
          <option key={x.id} value={i}>
            {x.title} ({filled[i]}/{x.fields.length})
          </option>
        ))}
      </select>
      <h2 className="mt-3.5 mb-1.5 text-[17px] font-semibold">{s.title}</h2>
      {s.fields.map((f) => {
        const id = `f-${f.key}`;
        const value = profile[f.key] ?? "";
        const derived = !value ? resolveValue(profile, f.key) : "";
        return (
          <div key={f.key}>
            <label htmlFor={id}>{f.label}</label>
            {f.type === "select" ? (
              <select id={id} value={value} onChange={(e) => update(f.key, e.target.value)} onBlur={save}>
                <option value="">—</option>
                {f.options!.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : f.type === "textarea" ? (
              <textarea id={id} rows={3} value={value} onChange={(e) => update(f.key, e.target.value)} onBlur={save} />
            ) : (
              <input
                id={id}
                type={f.type}
                value={value}
                placeholder={derived || f.hint}
                aria-invalid={!!f.validate?.(value)}
                aria-describedby={f.validate?.(value) ? `${id}-err` : undefined}
                onChange={(e) => update(f.key, e.target.value)}
                onBlur={save}
              />
            )}
            {f.validate?.(value) && <p id={`${id}-err`} className="mt-0.5 text-[13px] text-bad">{f.validate(value)}</p>}
            {f.key === "ews.validTill" && value && value < new Date().toISOString().slice(0, 10) && (
              <p className="mt-0.5 text-[13px] text-warn">This EWS certificate has expired. Get the new year's certificate and update these details and the upload in Documents.</p>
            )}
          </div>
        );
      })}
      <div className="my-2.5 flex flex-wrap items-center gap-2">
        {section > 0 && <button className="btn-secondary" onClick={() => (save(), setSection(section - 1))}>Back</button>}
        {section < SECTIONS.length - 1 && <button className="btn-primary" onClick={() => (save(), setSection(section + 1))}>Save & next</button>}
        <button className="btn-secondary" onClick={save}>Save</button>
        {saved && <span className="text-ok">Saved</span>}
      </div>
    </>
  );
}
