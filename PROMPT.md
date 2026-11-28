# Build Prompt: "ExamFill" — AI Form-Filling Chrome Extension for Indian Government Exams

## Role
You are a senior Chrome extension engineer. Build a production-quality Manifest V3 Chrome extension that helps Indian students fill government exam application forms (UPSC, SSC, RRB/Railway, IBPS/SBI, NTA (JEE/NEET/CUET/UGC-NET), State PSCs, Defence (NDA/CDS/AFCAT), Police, Teaching (CTET/TET), etc.).

The user enters their details and uploads documents ONCE. On any exam portal, the extension reads the form, uses an LLM to map form fields to the stored profile, fills them, and prepares uploads in the exact size/format each portal requires. The user reviews everything and submits manually.

## Hard rules (non-negotiable)
1. **Never auto-submit** a final application, never make payments, never solve CAPTCHAs, never read or enter OTPs automatically. Stop and hand control to the user at these points.
2. **Human review before every page "Save/Next"**: show a diff of what was filled, with confidence per field. Low-confidence fields are highlighted and left empty unless the user confirms.
3. **Local-first privacy**: all profile data and documents stay in the browser (IndexedDB), encrypted with AES-GCM using a key derived (PBKDF2/Argon2) from a user passphrase. No data leaves the device except the minimal payload sent to the LLM.
4. **PII minimisation for LLM calls**: send only field metadata (labels, names, types, options, surrounding text) plus the profile *schema keys* — never raw values, photos, signatures or marksheets. The LLM returns a mapping `{fieldSelector: profileKey | transform}`; values are substituted locally.
5. Respect each portal's terms. No bulk/multi-account automation, no request flooding, no bypassing portal security.

## Tech stack
- Manifest V3, TypeScript, Vite (+ CRXJS or equivalent), React for UI.
- Side Panel API for the main UI; content scripts for DOM reading/filling; service worker for LLM calls and orchestration.
- IndexedDB (via `idb`) for encrypted storage; `chrome.storage.session` for the unlocked key in memory only.
- Image processing: Canvas / OffscreenCanvas (resize, crop, compress JPEG to target KB). PDF handling: `pdf-lib` (compress/merge), `pdf.js` (render to image when a portal wants JPG).
- LLM: pluggable provider layer supporting **Anthropic Claude, OpenAI and Google Gemini** (see "LLM providers" below), via user-supplied API key or an optional thin backend proxy. Use structured JSON output / tool calling for mappings.

## LLM providers
- One interface in `src/background/llm/`:
  ```ts
  interface LLMProvider {
    id: "anthropic" | "openai" | "gemini";
    mapFields(snapshot: FormSnapshot, schema: ProfileSchema, hints?: PortalHints): Promise<FieldMapping[]>;
    parseUploadSpec(helpText: string): Promise<UploadSpec>;
    extractFromImage(image: Blob, docType: DocType): Promise<ExtractedFields>; // vision, onboarding only
  }
  ```
- Adapters: `anthropic.ts` (Messages API, tool use for JSON), `openai.ts` (Responses/Chat Completions API with `response_format: json_schema` structured outputs), `gemini.ts` (Gemini API `generateContent` with `responseMimeType: "application/json"` + `responseSchema`). Call REST with `fetch` from the service worker; no SDKs unless needed.
- Settings screen: pick provider, paste API key per provider (stored encrypted in the vault), choose model ID from a list fetched from the provider's models endpoint (no hard-coded model names), "Test connection" button.
- Optional fallback order (e.g., Gemini → OpenAI → Claude) when a call fails or returns invalid JSON.
- Validate every response with the same zod schema regardless of provider; retry once with the validation error appended, then fall back.
- Add each provider's API host to `host_permissions` only when the user enables that provider (`chrome.permissions.request`).
- The PII rules above apply to all providers equally. Show the user which provider each request goes to.
- Eval: run the same fixture mapping eval against all three providers and report accuracy, latency and cost per page.

## Feature 1 — Onboarding wizard (collect profile once)
A multi-step guided form in the side panel; save progress after every step; every field editable later.

**Personal**: full name (as in 10th certificate), name change history, father's name, mother's name, DOB, gender, marital status, nationality, religion, category (GEN/OBC-NCL/SC/ST/EWS) + certificate number/date/issuing authority, PwBD (type, %, certificate), ex-serviceman, minority, domicile state, Aadhaar (last 4 only stored by default; full optional), PAN, other ID proofs, identification marks (2), mother tongue, languages known.

**Contact**: mobile, alternate mobile, email, permanent address and correspondence address (house, street, locality, city, district, state, PIN, post office, police station), "same as permanent" toggle.

**Education** (repeatable entries):
- 10th: board, school, roll number, passing year, marks obtained/total, percentage/CGPA, result date.
- 12th / Diploma: board, stream, subjects, roll number, year, marks, percentage.
- Graduation (B.Tech/B.Sc/B.A/etc.): university, college, degree, branch, enrolment no., year, CGPA/percentage + conversion formula, final-year/appearing status.
- Post-graduation and other qualifications (optional).
- Store both raw marks and derived percentage; allow per-university CGPA→% formula.

**Other**: work experience, NCC/sports certificates, preferred exam centres (ranked list), post/zone preferences, height/weight/chest (for defence/police), bank details for refunds (optional).

**Documents** (upload once, keep original + generate variants on demand):
- Passport photo, signature, left thumb impression, handwritten declaration.
- 10th, 12th, graduation marksheets/certificates, category certificate, PwBD certificate, domicile, ID proof.

**AI assist in onboarding** (optional, user-triggered): extract fields from uploaded marksheet/ID images using a vision model, show extracted values for user confirmation before saving. Never save un-confirmed extractions.

## Feature 2 — Document variant engine
Each portal requires specific specs. Maintain a `portalSpecs` registry, e.g.:
```json
{
  "ssc.gov.in": {
    "photo": { "format": "jpg", "minKB": 20, "maxKB": 50, "widthPx": 350, "heightPx": 450, "background": "light", "dateOnPhoto": false },
    "signature": { "format": "jpg", "minKB": 10, "maxKB": 20, "widthPx": 140, "heightPx": 60 }
  }
}
```
- Auto resize/crop (face-centred crop for photos), iterative JPEG quality search to hit the KB window, PDF compression for certificates.
- When a spec is unknown, parse the instruction text near the upload input (e.g., "JPG, 10–20 KB, 3.5cm x 4.5cm") with the LLM into the same spec schema, then confirm with the user.
- Attach files to `<input type="file">` via `DataTransfer`; if the portal uses a custom uploader the extension cannot drive, offer a "Download ready file" button instead.
- Optional: add name + date strip on photo when the portal requires it (e.g., some UPSC/NDA rules).

## Feature 3 — Form understanding + filling agent
1. **Detect** a supported or unknown form page; show "Fill this page" in the side panel.
2. **Extract** a form snapshot from the DOM (including iframes and shadow DOM where allowed): for each control → stable selector, tag/type, name/id, label text (via `<label for>`, aria-label, aria-labelledby, nearest text, table header), placeholder, required flag, options for select/radio/checkbox, current value, section heading, and nearby help text.
3. **Map** with the LLM: input = snapshot + profile schema (keys, types, descriptions, *no values*) + portal hints. Output (strict JSON schema):
   ```json
   [{ "selector": "#txtFatherName", "profileKey": "personal.fatherName", "transform": "uppercase", "confidence": 0.96, "reason": "label 'Father's Name'" }]
   ```
   Supported transforms: uppercase, date formats (DD/MM/YYYY, DD-MM-YYYY, split day/month/year selects), percentage vs CGPA, option matching (map "OBC-NCL" to the portal's option text), address splitting, "same as" checkboxes.
4. **Fill** locally: use native value setters + dispatch `input`, `change`, `blur` events so React/Angular/ASP.NET portals register changes; handle dependent dropdowns (state → district) by waiting for options to load (MutationObserver with timeout); handle radio groups, checkboxes, date pickers, masked inputs.
5. **Review panel**: list every field: label, value filled, confidence, source key; one-click edit/undo; highlight fields on page; never touch fields the user locked.
6. **Multi-page flows**: remember progress per portal + application; resume after reload; detect validation errors on the page after "Save" and suggest fixes.
7. **Caching**: cache confirmed mappings per portal URL pattern so repeat visits need no LLM call; let the user mark mappings wrong to retrain the cache.
8. **Portal adapters** (optional overrides) for top portals — UPSC (upsconline), SSC, RRB, IBPS, NTA — with hand-written selectors and quirks; the LLM path is the fallback for everything else.

## Feature 4 — Safety & correctness
- Eligibility hints (age limit vs DOB + category relaxation, qualification) shown as *warnings only*, never blocking.
- Name/DOB consistency check against 10th certificate data; warn on mismatch.
- Pre-submit checklist screen: all fields reviewed, uploads previewed, user must tick "I have verified all details".
- Audit log per application (what was filled, when) stored locally; exportable as PDF for the user's records.
- Data export/import (encrypted JSON) and "wipe all data" button.

## UI/UX
- Side panel tabs: Profile, Documents, Fill Current Page, Applications, Settings.
- Hindi + English UI (i18n via `chrome.i18n`); large readable fonts; works on low-end laptops.
- Clear status: "Filled 42/48 fields · 4 need your input · 2 uploads ready".

## Project structure
```
src/
  background/       service worker: LLM client, orchestration, mapping cache
  content/          DOM snapshot, filler, uploader, highlighter
  sidepanel/        React app (onboarding, review, settings)
  lib/crypto/       key derivation, AES-GCM, vault
  lib/docs/         image/pdf processing, spec parser
  lib/profile/      schema (zod), transforms, validators
  adapters/         per-portal overrides
  specs/            portalSpecs registry
tests/
  fixtures/         saved HTML of real portal forms (sanitised) + synthetic forms
```

## Testing
- Unit tests (Vitest) for transforms, date/percentage conversion, option matching, image KB targeting, crypto round-trip.
- Playwright tests that load the extension against local fixture forms (plain HTML, React, ASP.NET-style postbacks, dependent dropdowns, iframes) and assert correct values + events fired.
- Mock LLM responses for deterministic tests; one live-LLM eval set measuring mapping accuracy on fixtures.

## Delivery plan (build in this order, each step runnable)
1. MV3 scaffold + side panel + encrypted vault + profile schema.
2. Onboarding wizard (manual entry) + document upload storage.
3. Document variant engine + spec registry.
4. DOM snapshot + deterministic filler on fixture forms (no LLM).
5. LLM provider layer (Claude, OpenAI, Gemini) + LLM mapping + review panel + mapping cache.
6. Multi-page flow, error detection, adapters for UPSC/SSC/RRB/IBPS/NTA.
7. Vision extraction from marksheets (optional), i18n, export/wipe, audit log.
8. Tests, Chrome Web Store packaging, privacy policy explaining data handling.

## Output expectations
For each step: list files created/changed, the code, how to load the unpacked extension and verify it, and known limitations. Ask before adding any dependency not listed above.
