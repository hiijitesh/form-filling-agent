// Single source of truth: drives the wizard UI and the schema sent to the LLM (keys + descriptions, never values).
export type FieldType = "text" | "date" | "select" | "number" | "email" | "tel" | "textarea";

export interface ProfileField {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  hint?: string;
}

export interface Section {
  id: string;
  title: string;
  fields: ProfileField[];
}

export type Profile = Record<string, string>;

const t = (key: string, label: string, hint?: string): ProfileField => ({ key, label, type: "text", hint });
const sel = (key: string, label: string, options: string[]): ProfileField => ({ key, label, type: "select", options });
const d = (key: string, label: string): ProfileField => ({ key, label, type: "date" });
const YES_NO = ["No", "Yes"];

function address(prefix: string, title: string): Section {
  return {
    id: prefix,
    title,
    fields: [
      t(`${prefix}.house`, "House / flat no."),
      t(`${prefix}.street`, "Street / road"),
      t(`${prefix}.locality`, "Locality / village"),
      t(`${prefix}.postOffice`, "Post office"),
      t(`${prefix}.policeStation`, "Police station"),
      t(`${prefix}.city`, "City / town"),
      t(`${prefix}.district`, "District"),
      t(`${prefix}.state`, "State"),
      { key: `${prefix}.pin`, label: "PIN code", type: "number" },
    ],
  };
}

function education(prefix: string, title: string, extra: ProfileField[] = []): Section {
  return {
    id: prefix,
    title,
    fields: [
      t(`${prefix}.board`, "Board / university"),
      t(`${prefix}.institute`, "School / college"),
      ...extra,
      t(`${prefix}.rollNo`, "Roll / enrolment number"),
      { key: `${prefix}.year`, label: "Passing year", type: "number" },
      { key: `${prefix}.marksObtained`, label: "Marks obtained", type: "number" },
      { key: `${prefix}.marksTotal`, label: "Maximum marks", type: "number" },
      { key: `${prefix}.percentage`, label: "Percentage", type: "number", hint: "Auto from marks if empty" },
      { key: `${prefix}.cgpa`, label: "CGPA (if graded)", type: "number" },
      d(`${prefix}.resultDate`, "Result declaration date"),
      sel(`${prefix}.status`, "Status", ["Passed", "Appearing"]),
    ],
  };
}

export const SECTIONS: Section[] = [
  {
    id: "personal",
    title: "Personal",
    fields: [
      t("personal.fullName", "Full name", "Exactly as in 10th certificate"),
      t("personal.firstName", "First name"),
      t("personal.middleName", "Middle name"),
      t("personal.lastName", "Last name"),
      sel("personal.nameChanged", "Name ever changed?", YES_NO),
      t("personal.fatherName", "Father's name"),
      t("personal.motherName", "Mother's name"),
      d("personal.dob", "Date of birth"),
      sel("personal.gender", "Gender", ["Male", "Female", "Transgender"]),
      sel("personal.maritalStatus", "Marital status", ["Unmarried", "Married", "Widowed", "Divorced"]),
      t("personal.nationality", "Nationality / country of nationality", "e.g. Indian"),
      t("personal.religion", "Religion"),
      t("personal.motherTongue", "Mother tongue"),
      t("personal.languages", "Languages known"),
      t("personal.idMark1", "Identification mark 1"),
      t("personal.idMark2", "Identification mark 2"),
      t("personal.domicileState", "Domicile state"),
      sel("personal.minority", "Minority?", YES_NO),
    ],
  },
  {
    id: "category",
    title: "Category & reservation",
    fields: [
      sel("category.category", "Category / Community (Railway calls it Community)", ["GEN", "OBC-NCL", "SC", "ST", "EWS"]),
      t("category.certNo", "Category / community / EWS certificate number"),
      d("category.certDate", "Category / community / EWS certificate date of issue"),
      t("category.certAuthority", "Certificate issuing authority", "e.g. Tehsildar, SDM, District Magistrate — as printed on the certificate"),
      sel("category.pwbd", "Person with benchmark disability?", YES_NO),
      t("category.pwbdType", "Disability type"),
      { key: "category.pwbdPercent", label: "Disability %", type: "number" },
      sel("category.exServiceman", "Ex-serviceman?", YES_NO),
    ],
  },
  {
    id: "ids",
    title: "Identity",
    fields: [
      t("ids.aadhaarLast4", "Aadhaar (last 4 digits)", "Full number not stored by default"),
      t("ids.pan", "PAN"),
      t("ids.otherIdType", "Other ID type (Voter ID, Passport…)"),
      t("ids.otherIdNo", "Other ID number"),
    ],
  },
  {
    id: "contact",
    title: "Contact",
    fields: [
      { key: "contact.mobile", label: "Mobile", type: "tel" },
      { key: "contact.altMobile", label: "Alternate mobile", type: "tel" },
      { key: "contact.email", label: "Email", type: "email" },
    ],
  },
  address("permAddr", "Permanent address"),
  { ...address("corrAddr", "Correspondence address"), fields: [sel("corrAddr.sameAsPermanent", "Same as permanent?", ["Yes", "No"]), ...address("corrAddr", "").fields] },
  education("tenth", "10th (Matriculation)", [t("tenth.serialNo", "Marksheet serial number", "Printed on the marksheet, not the roll number")]),
  education("twelfth", "12th / Diploma", [
    t("twelfth.stream", "Stream (Science/Commerce/Arts)"),
    t("twelfth.subjects", "Subjects"),
    t("twelfth.serialNo", "Marksheet serial number", "Printed on the marksheet, not the roll number"),
  ]),
  education("grad", "Graduation (B.Tech / B.Sc / B.A …)", [
    t("grad.degree", "Degree"),
    t("grad.branch", "Branch / major"),
    t("grad.provisionalCertNo", "Provisional certificate number"),
    d("grad.provisionalCertDate", "Provisional certificate issue date"),
  ]),
  education("pg", "Post-graduation (optional)", [t("pg.degree", "Degree"), t("pg.branch", "Specialisation")]),
  {
    id: "other",
    title: "Other",
    fields: [
      sel("other.examLanguage", "Choice of language for examination (question paper medium)", [
        "English", "Hindi", "Assamese", "Bengali", "Gujarati", "Kannada", "Konkani", "Malayalam",
        "Manipuri", "Marathi", "Odia", "Punjabi", "Tamil", "Telugu", "Urdu",
      ]),
      t("other.centre1", "Exam centre preference 1"),
      t("other.centre2", "Exam centre preference 2"),
      t("other.centre3", "Exam centre preference 3"),
      { key: "other.heightCm", label: "Height (cm)", type: "number" },
      { key: "other.weightKg", label: "Weight (kg)", type: "number" },
      { key: "other.chestCm", label: "Chest (cm)", type: "number" },
      { key: "other.experience", label: "Work experience", type: "textarea" },
      t("other.ncc", "NCC certificate (A/B/C)"),
    ],
  },
];

export const DOC_TYPES = [
  { id: "photo", label: "Passport photo", image: true },
  { id: "signature", label: "Signature", image: true },
  { id: "thumb", label: "Left thumb impression", image: true },
  { id: "declaration", label: "Handwritten declaration", image: true },
  { id: "tenthCert", label: "10th marksheet / certificate", image: false },
  { id: "twelfthCert", label: "12th marksheet / certificate", image: false },
  { id: "gradCert", label: "Graduation marksheet / degree", image: false },
  { id: "provisionalCert", label: "Provisional certificate (graduation)", image: false },
  { id: "categoryCert", label: "Category / community / EWS certificate", image: false },
  { id: "pwbdCert", label: "PwBD certificate", image: false },
  { id: "idProof", label: "ID proof", image: false },
] as const;
export type DocId = (typeof DOC_TYPES)[number]["id"];

export const ALL_FIELDS = SECTIONS.flatMap((s) => s.fields);

/** What the LLM sees: keys and descriptions only. */
export function schemaForLLM(): string {
  const fields = ALL_FIELDS.map((f) => `${f.key}: ${f.label}${f.options ? ` [${f.options.join("|")}]` : ""}`);
  const docs = DOC_TYPES.map((x) => `doc.${x.id}: file upload — ${x.label}`);
  return [...fields, ...docs].join("\n");
}

/** Derived values (percentage from marks) filled in locally. */
export function resolveValue(p: Profile, key: string): string {
  if (key.startsWith("corrAddr.") && key !== "corrAddr.sameAsPermanent" && p["corrAddr.sameAsPermanent"] === "Yes")
    return resolveValue(p, key.replace("corrAddr.", "permAddr."));
  const v = p[key] ?? "";
  if (v || !key.endsWith(".percentage")) return v;
  const base = key.slice(0, -".percentage".length);
  const got = Number(p[`${base}.marksObtained`]);
  const max = Number(p[`${base}.marksTotal`]);
  return got && max ? ((got / max) * 100).toFixed(2) : "";
}
