# ExamFill

Chrome extension (Manifest V3) that fills Indian government exam application forms from a profile you save once. You review every value and submit yourself.

## Run

```sh
npm install
npm run build        # outputs dist/
npm test             # unit tests
```

Load it: `chrome://extensions` → Developer mode → **Load unpacked** → pick `dist/`. Click the toolbar icon to open the side panel.

For live reload while developing: `npm run dev`, then load `dist/` the same way.

## Download a build

Every push to `main` builds the extension on GitHub Actions: open **Actions → Build extension → latest run → Artifacts** and download the zip (kept 90 days).

For a release your friends can grab: bump `version` in `package.json`, commit, then

```sh
git tag v0.1.1 && git push origin v0.1.1
```

The zip is attached to **Releases → v0.1.1**. Install: unzip → `chrome://extensions` → Developer mode → Load unpacked → pick the unzipped folder. To update, replace the folder and click reload; saved data is kept.

## Try it on the sample form

1. `npm run fixture` and open http://localhost:8080/sample-form.html
2. In the side panel: create a passphrase → fill **Profile** → upload a photo/signature in **Documents** → add an API key in **Settings** (Load → pick model → Test).
3. **Fill page** → Scan this page → review → Fill selected.

Expected: CAPTCHA/OTP fields are not listed, Password + Confirm get the same generated password (saved in ExamFill, copied, Chrome asked to save), Country of Nationality picks India, district fills after state loads, photo is resized to 200×230 and 20–50 KB, nothing is submitted.

## How it works

- `src/sidepanel/` — React + Tailwind UI. Holds the decrypted key in memory only; locks when the panel closes.
- `src/lib/vault.ts` — IndexedDB, AES-GCM, key from PBKDF2 (310k iterations) of your passphrase.
- `src/content/index.ts` — reads form fields (labels, options, help text — never current values) and fills them with native setters + events. Never clicks buttons.
- `src/llm/` — Claude, OpenAI, Gemini behind one `complete()` call with structured JSON output, zod validation, one retry, then the next provider.
- Mappings you confirm are cached per page, so repeat visits make no AI call.

## Not built yet

Vision extraction from marksheets, iframe forms, PDF compression, per-portal adapters, Hindi UI, audit log, eligibility checks, Playwright tests. Upload limits in `src/lib/specs.ts` are placeholders — verify against each exam notification.
