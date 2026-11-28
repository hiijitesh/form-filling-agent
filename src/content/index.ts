import { bestOption, type Option } from "../lib/transforms";
import type { ContentRequest, FillItem, FillResult, FormField } from "../lib/types";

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
  return text(el.parentElement).slice(0, 120);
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

function snapshot(): FormField[] {
  const out: FormField[] = [];
  const seenRadio = new Set<string>();
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("input,select,textarea"))) {
    const input = el as HTMLInputElement;
    const type = (input.type || el.tagName).toLowerCase();
    if (["hidden", "submit", "button", "reset", "image"].includes(type)) continue;
    if (input.disabled || !visible(el)) continue;
    const label = labelOf(el);
    // Read-only boxes are skipped, except datepicker boxes (common on RRB/SSC) which accept a typed value.
    if (input.readOnly && !/date|dob|dd[\/.-]mm/i.test(`${label} ${input.placeholder ?? ""} ${input.name} ${el.id} ${el.className}`)) continue;
    if (BLOCKED.test(`${label} ${input.name} ${el.id} ${input.placeholder ?? ""}`)) continue;

    if (type === "radio") {
      if (!input.name || seenRadio.has(input.name)) continue;
      seenRadio.add(input.name);
      const group = Array.from(document.querySelectorAll<HTMLInputElement>(`input[type=radio][name="${CSS.escape(input.name)}"]`));
      const groupLabel = el.closest("fieldset")?.querySelector("legend") ?? el.closest("td")?.previousElementSibling;
      out.push({
        selector: `input[type=radio][name="${CSS.escape(input.name)}"]`,
        kind: "radio",
        inputType: "radio",
        name: input.name,
        label: text(groupLabel) || label,
        placeholder: "",
        required: group.some((r) => r.required),
        options: group.map((r) => ({ value: r.value, text: labelOf(r) || r.value })),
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
          ? Array.from((el as HTMLSelectElement).options).slice(0, 60).map((o) => ({ value: o.value, text: o.text.trim() }))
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
    const hit = bestOption(radios.map((x) => ({ value: x.value, text: labelOf(x) || x.value })), item.value);
    const target = hit && radios.find((x) => x.value === hit.value);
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
  return r(false, "unsupported control");
}

async function fill(items: FillItem[]): Promise<FillResult[]> {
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

function highlight(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  const old = el.style.outline;
  el.style.outline = "3px solid #f59e0b";
  setTimeout(() => (el.style.outline = old), 2000);
}

/** Ask Chrome's password manager to save the login (shows Chrome's "Save password?" bubble). */
async function storeCredential(id: string, password: string): Promise<{ ok: boolean; note?: string }> {
  const PC = (window as any).PasswordCredential;
  if (!PC || !navigator.credentials?.store) return { ok: false, note: "This browser does not support saving from extensions" };
  try {
    await navigator.credentials.store(new PC({ id, password, name: id }));
    return { ok: true };
  } catch (e) {
    return { ok: false, note: String(e) };
  }
}

chrome.runtime.onMessage.addListener((msg: ContentRequest, _sender, reply) => {
  if (msg.type === "snapshot") reply(snapshot());
  else if (msg.type === "highlight") reply(highlight(msg.selector));
  else if (msg.type === "storeCredential") {
    storeCredential(msg.id, msg.password).then(reply);
    return true;
  }
  else if (msg.type === "fill") {
    fill(msg.items).then(reply);
    return true; // async reply
  }
});
