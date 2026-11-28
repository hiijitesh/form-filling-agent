// Pure value transforms + option matching. Shared by the side panel and the content script.
export const TRANSFORMS = [
  "none",
  "uppercase",
  "date:DD/MM/YYYY",
  "date:DD-MM-YYYY",
  "date:MM/DD/YYYY",
  "date:YYYY-MM-DD",
  "datePart:day",
  "datePart:month",
  "datePart:monthName",
  "datePart:year",
] as const;
export type Transform = (typeof TRANSFORMS)[number];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Profile dates are stored as YYYY-MM-DD (native date input). */
export function applyTransform(value: string, transform: Transform | string = "none"): string {
  if (!value) return value;
  if (transform === "uppercase") return value.toUpperCase();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (transform.startsWith("date:") && m) {
    const [, y, mo, dd] = m;
    return transform.slice(5).replace("YYYY", y).replace("MM", mo).replace("DD", dd);
  }
  if (transform.startsWith("datePart:") && m) {
    const [, y, mo, dd] = m;
    return { day: dd, month: mo, monthName: MONTHS[Number(mo) - 1], year: y }[transform.slice(9)] ?? value;
  }
  return value;
}

export interface Option {
  value: string;
  text: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Common portal spellings for the same choice.
const ALIASES: Record<string, string[]> = {
  gen: ["general", "ur", "unreserved", "gen"],
  obcncl: ["obc", "obcncl", "otherbackwardclass", "obcnoncreamylayer"],
  sc: ["sc", "scheduledcaste"],
  st: ["st", "scheduledtribe"],
  ews: ["ews", "economicallyweakersection"],
  male: ["male", "m"],
  female: ["female", "f"],
  transgender: ["transgender", "thirdgender", "t", "other"],
  unmarried: ["unmarried", "single", "nevermarried"],
  yes: ["yes", "y", "true"],
  no: ["no", "n", "false"],
};

/** Best option for a wanted value; null if nothing is a confident match. */
export function bestOption(options: Option[], wanted: string): Option | null {
  const w = norm(wanted);
  if (!w) return null;
  const candidates = new Set([w, ...(ALIASES[w] ?? [])]);
  const real = options.filter((o) => norm(o.text) && !/^(select|choose|--)/i.test(o.text.trim()));
  return (
    real.find((o) => candidates.has(norm(o.text)) || candidates.has(norm(o.value))) ??
    real.find((o) => (w.length >= 3 && norm(o.text).startsWith(w)) || (norm(o.text).length >= 3 && w.startsWith(norm(o.text)))) ??
    // Short wanted values ("SC") must not substring-match ("SCIENCE"), so require length 4+.
    (w.length >= 4 ? real.find((o) => norm(o.text).includes(w)) : undefined) ??
    null
  );
}
