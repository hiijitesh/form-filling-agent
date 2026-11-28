import { z } from "zod";

export const UploadSpecSchema = z.object({
  format: z.enum(["jpg", "png", "pdf"]),
  minKB: z.number().nonnegative().default(0),
  maxKB: z.number().positive(),
  widthPx: z.number().positive().optional(),
  heightPx: z.number().positive().optional(),
});
export type UploadSpec = z.infer<typeof UploadSpecSchema>;

/**
 * Binary-search JPEG quality so size lands in [minKB, maxKB]. `encode` is injected so this is testable without canvas.
 * Returns the best blob found, or throws if even the lowest quality is too big.
 */
export async function searchQuality(
  encode: (quality: number) => Promise<Blob>,
  minKB: number,
  maxKB: number,
): Promise<Blob> {
  let lo = 0.05;
  let hi = 0.95;
  let best: Blob | null = null;
  for (let i = 0; i < 8; i++) {
    const q = (lo + hi) / 2;
    const b = await encode(q);
    const kb = b.size / 1024;
    if (kb > maxKB) hi = q;
    else {
      best = b;
      if (kb >= minKB) return b;
      lo = q;
    }
  }
  if (best) return best; // under minKB even at high quality: portal will usually still accept; caller warns.
  const smallest = await encode(0.05);
  if (smallest.size / 1024 <= maxKB) return smallest;
  throw new Error(`Cannot compress below ${maxKB} KB at these dimensions`);
}

/** Resize (centre crop to aspect) and compress an image to the portal spec. */
export async function fitImage(file: Blob, spec: UploadSpec): Promise<Blob> {
  if (spec.format === "pdf") {
    // shortcut: PDFs are passed through, not compressed; add pdf-lib compression if portals reject sizes.
    if (file.size / 1024 > spec.maxKB) throw new Error(`PDF is ${Math.round(file.size / 1024)} KB, portal allows ${spec.maxKB} KB`);
    return file;
  }
  const img = await createImageBitmap(file);
  const w = spec.widthPx ?? img.width;
  const h = spec.heightPx ?? Math.round((img.height * w) / img.width);
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // transparent PNG signatures become white, not black, as JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, w, h);
  if (spec.format === "png") return canvas.convertToBlob({ type: "image/png" });
  return searchQuality((quality) => canvas.convertToBlob({ type: "image/jpeg", quality }), spec.minKB, spec.maxKB);
}

export function blobToDataURL(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}
