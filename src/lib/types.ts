import type { Option } from "./transforms";

/** One fillable control (radio groups collapsed into one field). */
export interface FormField {
  selector: string;
  kind: "text" | "select" | "radio" | "checkbox" | "file" | "date" | "textarea" | "password";
  maxLength?: number;
  inputType: string;
  name: string;
  label: string;
  placeholder: string;
  required: boolean;
  options?: Option[];
  section: string;
  help: string;
}

export type FillItem =
  | { selector: string; kind: "value"; value: string }
  | { selector: string; kind: "file"; dataUrl: string; filename: string };

export interface FillResult {
  selector: string;
  ok: boolean;
  note?: string;
}

export type ContentRequest =
  | { type: "snapshot" }
  | { type: "fill"; items: FillItem[] }
  | { type: "highlight"; selector: string }
  | { type: "storeCredential"; id: string; password: string };
