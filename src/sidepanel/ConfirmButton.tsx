import { useState } from "react";

/** Destructive action guard: user must type DELETE. (window.prompt/confirm are unreliable in side panels.) */
export function ConfirmButton({ label, warning, onConfirm }: { label: string; warning: string; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  if (!open)
    return (
      <button type="button" className="btn-secondary border-bad text-bad" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  return (
    <div className="card" role="alertdialog" aria-label={label}>
      <p className="m-0 text-bad">{warning}</p>
      <label htmlFor="confirm-delete">Type DELETE to confirm</label>
      <input id="confirm-delete" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} />
      <div className="my-2.5 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary" disabled={typed !== "DELETE"} onClick={onConfirm}>{label}</button>
        <button type="button" className="btn-secondary" onClick={() => (setOpen(false), setTyped(""))}>Cancel</button>
      </div>
    </div>
  );
}
