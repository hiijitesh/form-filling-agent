// Single source of truth: drives the wizard UI and the schema sent to the LLM (keys + descriptions, never values).
export type FieldType = "text" | "date" | "select" | "number" | "email" | "tel" | "textarea";

export interface ProfileField {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  hint?: string;
  validate?: (v: string) => string | null; // error message, or null if fine
}

// Verhoeff checksum: the last Aadhaar digit is a check digit, so typos are caught.
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export function validAadhaar(v: string): boolean {
  const d = v.replace(/\s/g, "");
  if (!/^[2-9]\d{11}$/.test(d)) return false;
  let c = 0;
  [...d].reverse().forEach((ch, i) => (c = VD[c][VP[i % 8][Number(ch)]]));
  return c === 0;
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
      // State PSCs (e.g. BPSC) use the state's own list and a state-issued certificate.
      sel("category.stateCategory", "State category (BPSC/state PSC)", ["UR", "BC", "EBC", "SC", "ST", "EWS"]),
      t("category.stateCertNo", "State caste / EWS certificate number"),
      d("category.stateCertDate", "State certificate date of issue"),
      t("category.stateCertAuthority", "State certificate issuing authority"),
      sel("category.freedomFighterDependent", "Grandchild of freedom fighter? (Bihar)", YES_NO),
      // EWS certificate is reissued every financial year (income of the previous year).
      t("ews.certNo", "EWS certificate number (current year)"),
      d("ews.certDate", "EWS certificate date of issue"),
      t("ews.financialYear", "EWS certificate financial year", "e.g. 2026-27"),
      d("ews.validTill", "EWS certificate valid till"),
      t("ews.certAuthority", "EWS certificate issuing authority"),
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
      {
        key: "ids.aadhaar",
        label: "Aadhaar number (12 digits)",
        type: "text",
        hint: "Stored encrypted on this device, never sent to the AI",
        validate: (v) => (!v || validAadhaar(v) ? null : "Not a valid Aadhaar number — check the digits"),
      },
      t("ids.aadhaarLast4", "Aadhaar last 4 digits", "Filled from the full number"),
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
  {
    id: "education",
    title: "Education summary",
    fields: [sel("education.highest", "Highest qualification", ["Matriculation", "Higher Secondary (10+2)", "Diploma", "Graduation", "Post Graduation"])],
  },
  education("tenth", "10th (Matriculation)", [t("tenth.serialNo", "Marksheet serial number", "Printed on the marksheet, not the roll number")]),
  education("twelfth", "12th / Diploma", [
    t("twelfth.stream", "Stream (Science/Commerce/Arts)"),
    t("twelfth.subjects", "Subjects"),
    t("twelfth.serialNo", "Marksheet serial number", "Printed on the marksheet, not the roll number"),
  ]),
  education("grad", "Graduation (B.Tech / B.Sc / B.A …)", [
    t("grad.degree", "Degree"),
    t("grad.branch", "Branch / major"),
    t("grad.collegeAddress", "College address"),
    t("grad.collegeCity", "College city"),
    t("grad.collegeState", "College state"),
    { key: "grad.collegePin", label: "College PIN code", type: "number" },
    t("grad.currentSemester", "Current semester / year (if appearing)"),
    t("grad.provisionalCertNo", "Provisional certificate number"),
    d("grad.provisionalCertDate", "Provisional certificate issue date"),
  ]),
  education("pg", "Post-graduation (optional)", [t("pg.degree", "Degree"), t("pg.branch", "Specialisation")]),
  {
    id: "gate",
    title: "GATE",
    fields: [
      t("gate.paper1", "GATE paper 1", "e.g. CS - Computer Science and Information Technology"),
      t("gate.paper2", "GATE paper 2 (optional)"),
      t("gate.city1", "GATE exam city choice 1"),
      t("gate.city2", "GATE exam city choice 2"),
      t("gate.city3", "GATE exam city choice 3"),
    ],
  },
  {
    id: "upsc",
    title: "UPSC",
    fields: [
      t("upsc.optionalSubject", "Optional subject (Mains)"),
      { key: "upsc.attemptsUsed", label: "Attempts already used", type: "number" },
      t("upsc.mediumOfExam", "Medium of Mains exam"),
      t("upsc.interviewLanguage", "Language for interview / personality test"),
      { key: "upsc.servicePreferences", label: "Service preferences (in order)", type: "textarea", hint: "e.g. IAS, IPS, IFS, IRS (IT)…" },
      { key: "upsc.cadrePreferences", label: "Cadre / zone preferences (in order)", type: "textarea" },
      t("upsc.mainsCentre", "Mains exam centre"),
    ],
  },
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
  { id: "categoryCert", label: "Caste / community certificate", image: false },
  { id: "ewsCert", label: "EWS certificate (re-upload every year)", image: false },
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
  if (key === "education.highest" && !p[key]) {
    // Derived from which education sections are filled.
    const lvl = [["pg", "Post Graduation"], ["grad", "Graduation"], ["twelfth", "Higher Secondary (10+2)"], ["tenth", "Matriculation"]];
    return lvl.find(([k]) => p[`${k}.board`] || p[`${k}.year`])?.[1] ?? "";
  }
  if (key === "ids.aadhaar") return (p[key] ?? "").replace(/\s/g, "");
  if (key === "ids.aadhaarLast4" && !p[key]) return resolveValue(p, "ids.aadhaar").slice(-4);
  if (key.startsWith("corrAddr.") && key !== "corrAddr.sameAsPermanent" && p["corrAddr.sameAsPermanent"] === "Yes")
    return resolveValue(p, key.replace("corrAddr.", "permAddr."));
  const v = p[key] ?? "";
  if (v || !key.endsWith(".percentage")) return v;
  const base = key.slice(0, -".percentage".length);
  const got = Number(p[`${base}.marksObtained`]);
  const max = Number(p[`${base}.marksTotal`]);
  return got && max ? ((got / max) * 100).toFixed(2) : "";
}
