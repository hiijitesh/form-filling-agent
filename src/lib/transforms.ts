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

/** Date format a text field asks for, read from its label/placeholder, e.g. "Date of Issue(dd/mm/yyyy)". */
export function dateFormatFromHint(hint: string): Transform | null {
  const m = /(dd|mm|yyyy)([\/.-])(dd|mm|yyyy)\2(dd|mm|yyyy)/i.exec(hint);
  if (!m) return null;
  const f = `date:${[m[1], m[3], m[4]].map((x) => x.toUpperCase()).join(m[2])}`;
  return (TRANSFORMS as readonly string[]).includes(f) ? (f as Transform) : null;
}

export interface Option {
  value: string;
  text: string;
}

const acronym = (s: string) =>
  s.replace(/\(.*?\)/g, "").split(/[^A-Za-z]+/).filter((x) => x && !/^(of|and|the|for)$/i.test(x)).map((x) => x[0].toLowerCase()).join("");
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Common portal spellings for the same choice.
const ALIASES: Record<string, string[]> = {
  gen: ["general", "ur", "unreserved", "gen"],
  obcncl: ["obc", "obcncl", "otherbackwardclass", "obcnoncreamylayer"],
  bc: ["bc", "backwardclass", "bci", "backwardclassi"],
  ebc: ["ebc", "extremelybackwardclass", "bcii", "mostbackwardclass", "ebcannexure1"],
  ur: ["ur", "general", "unreserved", "gen"],
  sc: ["sc", "scheduledcaste"],
  st: ["st", "scheduledtribe"],
  ews: ["ews", "economicallyweakersection"],
  male: ["male", "m"],
  female: ["female", "f"],
  transgender: ["transgender", "thirdgender", "t", "other"],
  unmarried: ["unmarried", "single", "nevermarried"],
  indian: ["india", "indian", "in"],
  india: ["india", "indian", "in"],
  sdm: ["sdm", "subdivisionalmagistrate", "subdivisionalofficer", "sdo"],
  dm: ["dm", "districtmagistrate", "collector", "districtcollector", "deputycommissioner"],
  tehsildar: ["tehsildar", "tahsildar", "tehsildaar"],
  yes: ["yes", "y", "true"],
  no: ["no", "n", "false"],
};

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length >= 3 && !["the", "and", "office", "officer"].includes(x)));

/** Fallback: option sharing the most meaningful words ("Revenue Officer, Tehsil" ~ "Tehsil Revenue"). Ties → no match. */
function byWords(options: Option[], wanted: string): Option | null {
  const w = words(wanted);
  if (!w.size) return null;
  const scored = options.map((o) => ({ o, n: [...words(o.text)].filter((x) => w.has(x)).length })).sort((a, b) => b.n - a.n);
  return scored[0]?.n && scored[0].n !== scored[1]?.n ? scored[0].o : null;
}

/** Best option for a wanted value; null if nothing is a confident match. */
export function bestOption(options: Option[], wanted: string): Option | null {
  const w = norm(wanted);
  if (!w) return null;
  const candidates = new Set([w, ...(ALIASES[w] ?? [])]);
  const real = options.filter((o) => norm(o.text) && !/^(select|choose|--)/i.test(o.text.trim()));
  return (
    real.find((o) => candidates.has(norm(o.text)) || candidates.has(norm(o.value))) ??
    // "Central Board of Secondary Education" ~ "CBSE"
    (w.length >= 3 ? real.find((o) => acronym(o.text) === w) : undefined) ??
    // "Backward Class (BC)": match the bracketed abbreviation or the name without it (not loose words, to avoid "in", "n").
    real.find((o) => [norm(o.text.replace(/\(.*?\)/g, "")), ...[...o.text.matchAll(/\(([^)]*)\)/g)].map((m) => norm(m[1]))].some((x) => x && candidates.has(x))) ??
    real.find((o) => (w.length >= 3 && norm(o.text).startsWith(w)) || (norm(o.text).length >= 3 && w.startsWith(norm(o.text)))) ??
    // Short wanted values ("SC") must not substring-match ("SCIENCE"), so require length 4+.
    (w.length >= 4 ? real.find((o) => norm(o.text).includes(w)) : undefined) ??
    byWords(real, wanted) ??
    null
  );
}

/**
 * Strong password most portals accept: 12 chars (or the field's maxlength if smaller, min 8),
 * at least one upper, lower, digit and one of @#$! (special sets beyond these are often rejected).
 */
export function generatePassword(maxLength?: number): string {
  const len = Math.max(8, Math.min(12, maxLength || 12));
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "@#$!"]; // no look-alikes (O0 l1 I)
  const all = sets.join("");
  const pick = (chars: string) => chars[crypto.getRandomValues(new Uint32Array(1))[0] % chars.length];
  const out = sets.map(pick);
  while (out.length < len) out.push(pick(all));
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.join("");
}
