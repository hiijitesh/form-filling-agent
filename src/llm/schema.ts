import { z } from "zod";
import { TRANSFORMS } from "../lib/transforms";
import type { FormField } from "../lib/types";
import { schemaForLLM } from "../lib/profile";

export const FieldMappingSchema = z.object({
  selector: z.string(),
  profileKey: z.string().nullable(),
  transform: z.enum(TRANSFORMS),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
});
export const MappingResponseSchema = z.object({ mappings: z.array(FieldMappingSchema) });
export type FieldMapping = z.infer<typeof FieldMappingSchema>;

// Hand-written JSON Schema (strict-mode compatible: all props required, no extra props).
export const MAPPING_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["mappings"],
  properties: {
    mappings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["selector", "profileKey", "transform", "confidence", "reason"],
        properties: {
          selector: { type: "string" },
          profileKey: { type: ["string", "null"] },
          transform: { type: "string", enum: [...TRANSFORMS] },
          confidence: { type: "number" },
          reason: { type: "string" },
        },
      },
    },
  },
} as const;

export const SPEC_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["format", "minKB", "maxKB", "widthPx", "heightPx"],
  properties: {
    format: { type: "string", enum: ["jpg", "png", "pdf"] },
    minKB: { type: "number" },
    maxKB: { type: "number" },
    widthPx: { type: ["number", "null"] },
    heightPx: { type: ["number", "null"] },
  },
} as const;

export const MAPPING_SYSTEM = `You map fields of an Indian government exam application form to keys of an applicant profile.
Rules:
- Use ONLY profile keys from the list. If no key fits, profileKey = null. Never invent keys.
- File inputs map to "doc.<id>" keys.
- State PSC forms (BPSC etc.) asking for the state's reservation category (BC/EBC/Annexure-I/II) or a state-issued caste certificate map to category.state*; central OBC-NCL/EWS fields map to category.category and category.cert*.
- Synonyms: "Community" (Railway/RRB) and "Caste" mean category. Community/caste certificate fields map to category.cert*. EWS / income-and-asset certificate fields map to ews.* (and doc.ewsCert for its upload).
- Pick a transform so the stored value fits the field. Profile dates are YYYY-MM-DD. For a native date input use "date:YYYY-MM-DD". For separate day/month/year controls use datePart:*. Use "uppercase" only if the form asks for capital letters.
- confidence: 0.9+ only when the label clearly matches. Ambiguous fields (e.g. "Name" that could be father's or candidate's) get < 0.7.
- Return one entry per form field, using its exact selector.
You never see the applicant's values. Do not ask for them.`;

/** PII-free payload: field metadata only (no current values). */
export function mappingUserPrompt(fields: FormField[]): string {
  const compact = fields.map((f) => ({
    selector: f.selector,
    kind: f.kind,
    type: f.inputType,
    label: f.label,
    name: f.name,
    placeholder: f.placeholder || undefined,
    section: f.section || undefined,
    options: f.options?.slice(0, 30).map((o) => o.text),
  }));
  return `PROFILE KEYS:\n${schemaForLLM()}\n\nFORM FIELDS (JSON):\n${JSON.stringify(compact)}`;
}

export const SPEC_SYSTEM = `Extract the upload requirement from the given help text of an exam portal. Return format, size window in KB (minKB 0 if none), and pixel dimensions (null if not stated; convert cm at 100 px/cm only if no px given).`;
