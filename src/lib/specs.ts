import type { UploadSpec } from "./image";

// Upload specs per portal host. VALUES ARE PLACEHOLDERS: verify against each exam notification before relying on them.
// Unknown portals: specs are parsed from the help text next to the upload box (LLM) and confirmed by the user.
export const PORTAL_SPECS: Record<string, Partial<Record<string, UploadSpec>>> = {
  "ssc.gov.in": {
    photo: { format: "jpg", minKB: 20, maxKB: 50, widthPx: 350, heightPx: 450 },
    signature: { format: "jpg", minKB: 10, maxKB: 20, widthPx: 140, heightPx: 60 },
  },
  "upsconline.nic.in": {
    photo: { format: "jpg", minKB: 20, maxKB: 300, widthPx: 350, heightPx: 350 },
    signature: { format: "jpg", minKB: 20, maxKB: 300, widthPx: 350, heightPx: 350 },
  },
  "ibps.in": {
    photo: { format: "jpg", minKB: 20, maxKB: 50, widthPx: 200, heightPx: 230 },
    signature: { format: "jpg", minKB: 10, maxKB: 20, widthPx: 140, heightPx: 60 },
    thumb: { format: "jpg", minKB: 20, maxKB: 50, widthPx: 240, heightPx: 240 },
    declaration: { format: "jpg", minKB: 50, maxKB: 100, widthPx: 800, heightPx: 400 },
  },
};

export function specFor(host: string, docId: string): UploadSpec | undefined {
  const entry = Object.entries(PORTAL_SPECS).find(([h]) => host === h || host.endsWith(`.${h}`));
  return entry?.[1][docId];
}

/** Regex parse of help text like "JPG, 10-20 KB, 140x60 px". LLM is used only if this fails. */
export function parseSpecText(text: string): UploadSpec | null {
  const kb = /(\d+)\s*(?:kb)?\s*(?:-|–|to)\s*(\d+)\s*kb/i.exec(text) ?? /(?:max(?:imum)?|upto|up to|less than)\s*(\d+)\s*kb/i.exec(text);
  if (!kb) return null;
  const [minKB, maxKB] = kb[2] ? [Number(kb[1]), Number(kb[2])] : [0, Number(kb[1])];
  const px = /(\d{2,4})\s*[x×*]\s*(\d{2,4})\s*(?:px|pixels)/i.exec(text);
  const format = /pdf/i.test(text) && !/jpe?g/i.test(text) ? "pdf" : /png/i.test(text) && !/jpe?g/i.test(text) ? "png" : "jpg";
  return { format, minKB, maxKB, ...(px ? { widthPx: Number(px[1]), heightPx: Number(px[2]) } : {}) };
}
