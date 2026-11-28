// DOM reading/filling, kept free of chrome.* so it can also run in a plain page for testing.
import { bestOption, type Option } from "../lib/transforms";
import type { FillItem, FillResult, FormField } from "../lib/types";

// Fields the extension must never touch: user handles these (hard rule).
const BLOCKED = /captcha|\botp\b|one.?time pass|security code|verification code|\bcvv\b|card number|\bupi\b/i;
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

// Select2/Chosen hide the real <select> and draw their own widget; the hidden select is still the one to fill.
function enhancedSelect(el: HTMLElement) {
  return el.tagName === "SELECT" && (el.classList.contains("select2-hidden-accessible") || /select2|chosen/.test(el.nextElementSibling?.className ?? ""));
}

function visible(el: HTMLElement) {
  if (enhancedSelect(el)) return true;
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
}

function uniqueSelector(el: Element): string {
  if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`;
  const name = el.getAttribute("name");
  if (name) {
    const s = `${el.tagName.toLowerCase()}[name="${CSS.escape(name)}"]`;
    if (document.querySelectorAll(s).length === 1) return s;
  }
  const parts: string[] = [];
  for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
    const parent: Element | null = e.parentElement;
    const same = parent ? Array.from(parent.children).filter((c) => c.tagName === e!.tagName) : [];
    parts.unshift(`${e.tagName.toLowerCase()}${same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ""}`);
  }
  return `body > ${parts.join(" > ")}`;
}

function labelOf(el: HTMLElement): string {
  const own = (el as HTMLInputElement).labels?.[0];
  if (own) return text(own);
  const aria = el.getAttribute("aria-label");
  if (aria) return aria;
  const by = el.getAttribute("aria-labelledby");
  if (by) return by.split(/\s+/).map((id) => text(document.getElementById(id))).join(" ");
  // Table layouts (common on govt portals): label is in the previous cell.
  const cell = el.closest("td,th");
  if (cell?.previousElementSibling) return text(cell.previousElementSibling).slice(0, 120);
  const prev = el.previousElementSibling;
  if (prev && text(prev)) return text(prev).slice(0, 120);
  return questionBefore(el) || text(el.parentElement).slice(0, 120);
}

/** Text of one radio/checkbox choice: its own label only, never the question above it. */
function optionText(el: HTMLInputElement): string {
  const own = el.labels?.[0];
  if (own && text(own)) return text(own);
  const next = el.nextSibling?.textContent?.trim() || (el.nextElementSibling ? text(el.nextElementSibling) : "");
  if (next) return next.slice(0, 60);
  const parent = el.parentElement && el.parentElement.querySelectorAll("input").length === 1 ? text(el.parentElement) : "";
  return parent.slice(0, 60) || el.value;
}

const QUESTION = "label,legend,.label,[class*=label],h1,h2,h3,h4,h5,h6,p";

/**
 * Nearest question text above a field, e.g. Angular forms where "5. Date Of Birth*" is a <label> not linked to the input.
 * Skips labels of radio/checkbox options ("Yes"/"No") and anything containing a control.
 */
function questionBefore(el: Element): string {
  let scope: Element = el;
  for (let i = 0; i < 5 && scope.parentElement && scope.parentElement !== document.body; i++) scope = scope.parentElement;
  const isOptionLabel = (l: Element) => {
    const f = l instanceof HTMLLabelElement ? l.control : null;
    return !!f && /radio|checkbox/.test((f as HTMLInputElement).type);
  };
  const hit = Array.from(scope.querySelectorAll(QUESTION))
    .filter((l) => l.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
    .filter((l) => !l.querySelector("input,select,textarea") && !isOptionLabel(l) && text(l))
    .pop();
  return hit ? text(hit).slice(0, 120) : "";
}

function sectionOf(el: HTMLElement): string {
  const fs = el.closest("fieldset");
  if (fs) return text(fs.querySelector("legend"));
  // Nearest heading above the field.
  const heads = Array.from(document.querySelectorAll("h1,h2,h3,h4,legend,.panel-heading,.card-header"));
  let best = "";
  for (const h of heads) if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) best = text(h);
  return best.slice(0, 80);
}

function helpOf(el: HTMLElement): string {
  const ids = el.getAttribute("aria-describedby");
  if (ids) return ids.split(/\s+/).map((id) => text(document.getElementById(id))).join(" ").slice(0, 300);
  const row = el.closest("tr,.form-group,.row,div");
  return text(row).slice(0, 300);
}

// ---- Custom dropdowns (div/li widgets on SSC, Angular Material, etc.) ----
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const OPTION = "[role=option],mat-option,li,.option,.dropdown-item";

/** Clickable widgets that behave like a <select> but aren't one. */
function customDropdowns(): HTMLElement[] {
  const found = Array.from(
    document.querySelectorAll<HTMLElement>("[role=combobox]:not(input),mat-select,[aria-haspopup=listbox]:not(input),[tabindex]"),
  ).filter((e) => {
    if (e.matches("input,select,textarea,a,button") || !visible(e)) return false;
    if (e.matches("[role=combobox],mat-select,[aria-haspopup=listbox]")) return true;
    // Generic: focusable box inside something named dropdown/select, showing a placeholder like "Select".
    return !!e.closest("[class*=dropdown],[class*=select]") && /^(--\s*)?(select|choose)\b/i.test(text(e)) && text(e).length < 40;
  });
  return found.filter((e) => !found.some((o) => o !== e && o.contains(e))); // outermost only
}

function visibleOptions(root: Element | Document, exclude?: Set<Element>): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(OPTION)).filter((o) => visible(o) && text(o) && !exclude?.has(o) && !o.querySelector(OPTION));
}

/** Open a custom dropdown and return its option elements (left open). */
async function openCustom(trigger: HTMLElement, waitMs = 600): Promise<HTMLElement[]> {
  const before = new Set(visibleOptions(document));
  trigger.click();
  const deadline = Date.now() + waitMs;
  for (;;) {
    await sleep(150);
    const opts = visibleOptions(document, before);
    if (opts.length || Date.now() > deadline) return opts;
  }
}

async function closeCustom(trigger: HTMLElement, opts: HTMLElement[]) {
  if (opts.some((o) => o.isConnected && visible(o))) trigger.click();
  await sleep(100);
  if (opts.some((o) => o.isConnected && visible(o))) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

export async function snapshot(): Promise<FormField[]> {
  const out = snapshotNative();
  for (const el of customDropdowns()) {
    const label = labelOf(el);
    if (BLOCKED.test(label)) continue;
    const opts = await openCustom(el);
    await closeCustom(el, opts);
    out.push({
      selector: uniqueSelector(el),
      kind: "select",
      inputType: "custom-select",
      name: "",
      label,
      placeholder: text(el).slice(0, 40),
      required: /\*/.test(label),
      options: [...new Set(opts.map((o) => text(o)))].slice(0, 300).map((t) => ({ value: t, text: t })),
      section: sectionOf(el),
      help: "",
    });
  }
  return out;
}

function snapshotNative(): FormField[] {
  const out: FormField[] = [];
  const seenRadio = new Set<string>();
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("input,select,textarea"))) {
    const input = el as HTMLInputElement;
    const type = (input.type || el.tagName).toLowerCase();
    if (["hidden", "submit", "button", "reset", "image"].includes(type)) continue;
    if (input.disabled || !visible(el)) continue;
    // A checkbox's own text ("I Agree…") is its label; the question above belongs to other fields.
    const own = type === "checkbox" ? optionText(input) : "";
    const label = own && own !== input.value ? own : labelOf(el); // optionText falls back to value ("on")
    // Read-only boxes are skipped, except datepicker boxes (common on RRB/SSC) which accept a typed value.
    if (input.readOnly && !/date|dob|dd[\/.-]mm/i.test(`${label} ${input.placeholder ?? ""} ${input.name} ${el.id} ${el.className}`)) continue;
    if (BLOCKED.test(`${label} ${input.name} ${el.id} ${input.placeholder ?? ""}`)) continue;

    if (type === "radio") {
      if (!input.name || seenRadio.has(input.name)) continue;
      seenRadio.add(input.name);
      const group = Array.from(document.querySelectorAll<HTMLInputElement>(`input[type=radio][name="${CSS.escape(input.name)}"]`));
      const groupLabel = el.closest("fieldset")?.querySelector("legend") ?? el.closest("td")?.previousElementSibling;
      const question = text(groupLabel) || questionBefore(group[0]);
      out.push({
        selector: `input[type=radio][name="${CSS.escape(input.name)}"]`,
        kind: "radio",
        inputType: "radio",
        name: input.name,
        label: question || label,
        placeholder: "",
        required: group.some((r) => r.required),
        options: group.map((r) => ({ value: r.value, text: optionText(r) })),
        section: sectionOf(el),
        help: "",
      });
      continue;
    }
    const kind: FormField["kind"] =
      el.tagName === "SELECT" ? "select" : el.tagName === "TEXTAREA" ? "textarea" : type === "password" ? "password" : type === "checkbox" ? "checkbox" : type === "file" ? "file" : type === "date" ? "date" : "text";
    out.push({
      selector: uniqueSelector(el),
      kind,
      inputType: type,
      name: input.name ?? "",
      label,
      placeholder: input.placeholder ?? "",
      required: input.required,
      maxLength: input.maxLength > 0 ? input.maxLength : undefined,
      options:
        kind === "select"
          ? Array.from((el as HTMLSelectElement).options).slice(0, 300).map((o) => ({ value: o.value, text: o.text.trim() }))
          : undefined,
      section: sectionOf(el),
      help: kind === "file" ? helpOf(el) : "",
    });
  }
  return out;
}

function setNative(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  // Native setter so React/Angular see the change.
  const proto = Object.getPrototypeOf(el);
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
}

function fire(el: HTMLElement, ...events: string[]) {
  for (const e of events) el.dispatchEvent(new Event(e, { bubbles: true }));
}

async function waitForOptions(sel: HTMLSelectElement, wanted: string, ms = 4000): Promise<Option | null> {
  // Dependent dropdowns (state → district) load options after the parent changes.
  const deadline = Date.now() + ms;
  for (;;) {
    const opts = Array.from(sel.options).map((o) => ({ value: o.value, text: o.text.trim() }));
    const hit = bestOption(opts, wanted);
    if (hit || Date.now() > deadline) return hit;
    await sleep(250);
  }
}

async function fillOne(item: FillItem): Promise<FillResult> {
  const r = (ok: boolean, note?: string): FillResult => ({ selector: item.selector, ok, note });
  if (item.kind === "file") {
    const input = document.querySelector<HTMLInputElement>(item.selector);
    if (!input) return r(false, "not found");
    const blob = await (await fetch(item.dataUrl)).blob();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], item.filename, { type: blob.type }));
    input.files = dt.files;
    fire(input, "input", "change");
    return r(true);
  }

  if (item.selector.startsWith("input[type=radio]")) {
    const radios = Array.from(document.querySelectorAll<HTMLInputElement>(item.selector));
    const hit = bestOption(radios.map((x, i) => ({ value: String(i), text: optionText(x) })), item.value);
    const target = hit && radios[Number(hit.value)]; // index: portals often give every radio the same value
    if (!target) return r(false, `no option matches "${item.value}"`);
    target.click();
    return r(true, hit.text);
  }

  const el = document.querySelector<HTMLElement>(item.selector);
  if (!el) return r(false, "not found");
  if (el instanceof HTMLSelectElement) {
    const hit = await waitForOptions(el, item.value);
    if (!hit) return r(false, `no option matches "${item.value}"`);
    el.focus();
    setNative(el, hit.value);
    fire(el, "input", "change", "blur");
    return r(true, hit.text);
  }
  if (el instanceof HTMLInputElement && el.type === "checkbox") {
    const want = /^(yes|y|true|1)$/i.test(item.value);
    if (el.checked !== want) el.click();
    return r(true);
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.focus();
    setNative(el, el.maxLength > 0 ? item.value.slice(0, el.maxLength) : item.value);
    fire(el, "input", "change", "blur");
    return r(true, el.maxLength > 0 && item.value.length > el.maxLength ? `cut to ${el.maxLength} chars` : undefined);
  }
  // Custom dropdown widget: open it, click the best-matching option.
  const deadline = Date.now() + 4000; // dependent lists (state → district) load after the parent changes
  for (;;) {
    const opts = await openCustom(el);
    const hit = bestOption(opts.map((o, i) => ({ value: String(i), text: text(o) })), item.value);
    if (hit) {
      opts[Number(hit.value)].click();
      await sleep(150);
      return r(true, hit.text);
    }
    await closeCustom(el, opts);
    if (Date.now() > deadline) return r(false, opts.length ? `no option matches "${item.value}"` : "dropdown did not open");
    await sleep(400);
  }
}

export async function fill(items: FillItem[]): Promise<FillResult[]> {
  const results: FillResult[] = [];
  // Sequential + small gap: postback/AJAX portals need time between dependent fields. Never clicks submit.
  for (const item of items) {
    try {
      results.push(await fillOne(item));
    } catch (e) {
      results.push({ selector: item.selector, ok: false, note: String(e) });
    }
    await sleep(120);
  }
  return results;
}

export function highlight(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  const old = el.style.outline;
  el.style.outline = "3px solid #f59e0b";
  setTimeout(() => (el.style.outline = old), 2000);
}

/** Ask Chrome's password manager to save the login (shows Chrome's "Save password?" bubble). */
export async function storeCredential(id: string, password: string): Promise<{ ok: boolean; note?: string }> {
  const PC = (window as any).PasswordCredential;
  if (!PC || !navigator.credentials?.store) return { ok: false, note: "This browser does not support saving from extensions" };
  try {
    await navigator.credentials.store(new PC({ id, password, name: id }));
    return { ok: true };
  } catch (e) {
    return { ok: false, note: String(e) };
  }
}

