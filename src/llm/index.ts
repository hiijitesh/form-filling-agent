import type { ZodType } from "zod";
import type { FormField } from "../lib/types";
import { UploadSpecSchema, type UploadSpec } from "../lib/image";
import { complete, type ProviderConfig, type ProviderId } from "./providers";
import {
  MAPPING_JSON_SCHEMA,
  MAPPING_SYSTEM,
  MappingResponseSchema,
  SPEC_JSON_SCHEMA,
  SPEC_SYSTEM,
  mappingUserPrompt,
  type FieldMapping,
} from "./schema";

export interface LLMSettings {
  order: ProviderId[]; // enabled providers, in fallback order
  providers: Partial<Record<ProviderId, ProviderConfig>>;
}

export interface LLMResult<T> {
  value: T;
  provider: ProviderId;
  model: string;
}

type Complete = typeof complete;

// Overload/rate-limit errors (429/5xx) are temporary: wait and retry the same provider before falling back.
export const BUSY_RETRY_DELAYS_MS = [2000, 6000];
const isBusy = (msg: string) => /^(429|500|502|503|504):/.test(msg);
const entryIsBusy = (err: string) => isBusy(err.slice(err.indexOf(": ") + 2));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Try providers in order; each gets one retry with the validation error appended. */
export async function runStructured<T>(
  settings: LLMSettings,
  system: string,
  user: string,
  jsonSchema: Record<string, unknown>,
  zod: ZodType<T>,
  call: Complete = complete,
): Promise<LLMResult<T>> {
  const errors: string[] = [];
  for (const id of settings.order) {
    const cfg = settings.providers[id];
    if (!cfg?.apiKey || !cfg.model) continue;
    let prompt = user;
    let busyRetries = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await call(id, cfg, system, prompt, jsonSchema);
        const parsed = zod.safeParse(JSON.parse(raw));
        if (parsed.success) return { value: parsed.data, provider: id, model: cfg.model };
        prompt = `${user}\n\nYour previous answer was invalid: ${parsed.error.message.slice(0, 800)}\nReturn corrected JSON.`;
        errors.push(`${id}: invalid JSON shape`);
      } catch (e) {
        const msg = (e as Error).message;
        if (isBusy(msg) && busyRetries < BUSY_RETRY_DELAYS_MS.length) {
          await sleep(BUSY_RETRY_DELAYS_MS[busyRetries++]);
          attempt--; // busy retry doesn't use up the invalid-JSON retry
          continue;
        }
        errors.push(`${id}: ${msg}`);
        break; // auth/network error or still busy: move to next provider
      }
    }
  }
  if (!errors.length) throw new Error("No AI provider configured. Add an API key in Settings.");
  const hint = errors.some(entryIsBusy) ? "\nThe AI service is overloaded. Try again in a minute, pick another model, or enable a second provider in Settings." : "";
  throw new Error(errors.join("\n") + hint);
}

export async function mapFields(settings: LLMSettings, fields: FormField[]): Promise<LLMResult<FieldMapping[]>> {
  const r = await runStructured(settings, MAPPING_SYSTEM, mappingUserPrompt(fields), MAPPING_JSON_SCHEMA, MappingResponseSchema);
  const known = new Set(fields.map((f) => f.selector));
  return { ...r, value: r.value.mappings.filter((m) => known.has(m.selector)) };
}

export async function parseUploadSpec(settings: LLMSettings, helpText: string, call: Complete = complete): Promise<LLMResult<UploadSpec>> {
  const nullable = UploadSpecSchema.extend({
    widthPx: UploadSpecSchema.shape.widthPx.nullable().transform((v) => v ?? undefined),
    heightPx: UploadSpecSchema.shape.heightPx.nullable().transform((v) => v ?? undefined),
  });
  return runStructured(settings, SPEC_SYSTEM, helpText, SPEC_JSON_SCHEMA, nullable as unknown as ZodType<UploadSpec>, call);
}
