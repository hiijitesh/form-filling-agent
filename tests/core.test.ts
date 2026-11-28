import { describe, expect, it } from "vitest";
import { applyTransform, bestOption, dateFormatFromHint, generatePassword } from "../src/lib/transforms";
import { resolveValue, schemaForLLM, validAadhaar } from "../src/lib/profile";
import { parseSpecText, specFor } from "../src/lib/specs";
import { searchQuality } from "../src/lib/image";
import { deriveKey, openJSON, randomBytes, reencrypt, sealJSON } from "../src/lib/crypto";
import { BUSY_RETRY_DELAYS_MS, parseUploadSpec, runStructured } from "../src/llm";
import { MappingResponseSchema } from "../src/llm/schema";
import { toGeminiSchema } from "../src/llm/providers";

describe("transforms", () => {
  it("formats dates", () => {
    expect(applyTransform("2001-03-09", "date:DD/MM/YYYY")).toBe("09/03/2001");
    expect(applyTransform("2001-03-09", "datePart:monthName")).toBe("March");
    expect(applyTransform("ravi kumar", "uppercase")).toBe("RAVI KUMAR");
    expect(applyTransform("not-a-date", "date:DD/MM/YYYY")).toBe("not-a-date");
  });

  it("matches portal option spellings", () => {
    const opts = [
      { value: "", text: "--Select--" },
      { value: "1", text: "General (UR)" },
      { value: "2", text: "Other Backward Class" },
      { value: "3", text: "Science" },
      { value: "4", text: "SC" },
    ];
    expect(bestOption(opts, "SC")?.value).toBe("4"); // not "Science"
    expect(bestOption(opts, "OBC-NCL")?.value).toBe("2");
    expect(bestOption(opts, "Select")).toBeNull();
    expect(bestOption([{ value: "M", text: "M" }, { value: "F", text: "F" }], "Female")?.value).toBe("F");
  });
});

describe("password + nationality", () => {
  it("generates strong portal-friendly passwords", () => {
    for (let i = 0; i < 200; i++) {
      const p = generatePassword();
      expect(p).toHaveLength(12);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[0-9]/);
      expect(p).toMatch(/[@#$!]/);
      expect(p).toMatch(/^[A-Za-z0-9@#$!]+$/);
    }
    expect(generatePassword(10)).toHaveLength(10);
    expect(generatePassword(4)).toHaveLength(8);
    expect(new Set(Array.from({ length: 50 }, () => generatePassword())).size).toBe(50);
  });

  it("handles Railway community certificate fields", () => {
    expect(dateFormatFromHint("Community Certificate Date of Issue(dd/mm/yyyy) *")).toBe("date:DD/MM/YYYY");
    expect(dateFormatFromHint("DOB (DD-MM-YYYY)")).toBe("date:DD-MM-YYYY");
    expect(dateFormatFromHint("Date of issue")).toBeNull();
    const auth = [
      { value: "", text: "Select" },
      { value: "1", text: "District Magistrate / Collector" },
      { value: "2", text: "Sub-Divisional Magistrate" },
      { value: "3", text: "Tahsildar" },
      { value: "4", text: "Revenue Officer not below rank of Tehsil" },
    ];
    expect(bestOption(auth, "SDM")?.value).toBe("2");
    expect(bestOption(auth, "Tehsildar")?.value).toBe("3");
    expect(bestOption(auth, "Collector")?.value).toBe("1");
    expect(bestOption(auth, "Select")).toBeNull();
    expect(bestOption([{ value: "E", text: "EWS (Economically Weaker Section)" }, { value: "G", text: "UR" }], "EWS")?.value).toBe("E");
  });

  it("matches Bihar categories", () => {
    const opts = [{ value: "", text: "Select" }, { value: "1", text: "Backward Class (BC)" }, { value: "2", text: "Extremely Backward Class (EBC)" }, { value: "3", text: "Unreserved" }];
    expect(bestOption(opts, "EBC")?.value).toBe("2");
    expect(bestOption(opts, "BC")?.value).toBe("1");
    expect(bestOption(opts, "UR")?.value).toBe("3");
  });

  it("matches board acronyms and derives highest qualification", () => {
    const boards = [{ value: "1", text: "Bihar School Examination Board" }, { value: "2", text: "Central Board of Secondary Education" }];
    expect(bestOption(boards, "CBSE")?.value).toBe("2");
    expect(bestOption(boards, "BSEB")?.value).toBe("1");
    expect(resolveValue({ "tenth.year": "2016", "grad.board": "AKTU" }, "education.highest")).toBe("Graduation");
  });

  it("matches Indian to India", () => {
    const opts = [{ value: "", text: "--Select--" }, { value: "NP", text: "Nepal" }, { value: "IN", text: "India" }];
    expect(bestOption(opts, "Indian")?.value).toBe("IN");
    expect(bestOption(opts, "INDIA")?.value).toBe("IN");
  });
});

describe("profile", () => {
  it("derives percentage and copies permanent address", () => {
    const p = { "tenth.marksObtained": "450", "tenth.marksTotal": "500", "corrAddr.sameAsPermanent": "Yes", "permAddr.pin": "110001" };
    expect(resolveValue(p, "tenth.percentage")).toBe("90.00");
    expect(resolveValue(p, "corrAddr.pin")).toBe("110001");
  });

  it("validates Aadhaar and derives last 4", () => {
    // Build a checksum-valid number from a made-up prefix (not a real person's).
    const base = "23456789012";
    const valid = Array.from({ length: 10 }, (_, d) => base + d).find(validAadhaar)!;
    expect(valid).toBeDefined();
    expect(validAadhaar(valid.replace(/(\d{4})/g, "$1 ").trim())).toBe(true);
    expect(validAadhaar(valid.slice(0, 11) + ((Number(valid[11]) + 1) % 10))).toBe(false); // one typo caught
    expect(validAadhaar("123456789012")).toBe(false); // can't start with 0/1
    expect(resolveValue({ "ids.aadhaar": valid.replace(/(\d{4})/g, "$1 ").trim() }, "ids.aadhaar")).toBe(valid);
    expect(resolveValue({ "ids.aadhaar": valid }, "ids.aadhaarLast4")).toBe(valid.slice(-4));
  });

  it("LLM schema has keys but no values", () => {
    const s = schemaForLLM();
    expect(s).toContain("personal.fatherName");
    expect(s).toContain("doc.photo");
    expect(s).toContain("doc.provisionalCert");
    expect(s).toContain("tenth.serialNo");
    expect(s).toContain("twelfth.serialNo");
    expect(s).toContain("other.examLanguage");
    expect(s).toContain("gate.paper1");
    expect(s).toContain("doc.ewsCert");
    expect(s).toContain("ews.validTill");
    expect(s).not.toMatch(/\d{12}/);
    expect(s).toContain("upsc.optionalSubject");
    expect(s).toContain("grad.collegePin");
  });
});

describe("upload specs", () => {
  it("parses help text", () => {
    expect(parseSpecText("Photo in JPG, 20-50 KB, 200 x 230 pixels")).toEqual({ format: "jpg", minKB: 20, maxKB: 50, widthPx: 200, heightPx: 230 });
    expect(parseSpecText("Upload PDF up to 300 KB")).toEqual({ format: "pdf", minKB: 0, maxKB: 300 });
    expect(parseSpecText("Upload your photo")).toBeNull();
    expect(specFor("www.ssc.gov.in", "photo")?.maxKB).toBe(50);
  });

  it("finds a quality inside the KB window", async () => {
    const encode = async (q: number) => new Blob([new Uint8Array(Math.round(q * 100 * 1024))]); // size ∝ quality
    const b = await searchQuality(encode, 20, 30);
    expect(b.size / 1024).toBeGreaterThanOrEqual(20);
    expect(b.size / 1024).toBeLessThanOrEqual(30);
    await expect(searchQuality(async () => new Blob([new Uint8Array(200 * 1024)]), 10, 20)).rejects.toThrow();
  });
});

describe("crypto", () => {
  it("round-trips and rejects wrong passphrase", async () => {
    const salt = randomBytes(16);
    const k = await deriveKey("correct horse", salt);
    const sealed = await sealJSON(k, { name: "Ravi" });
    expect(await openJSON(k, sealed)).toEqual({ name: "Ravi" });
    await expect(openJSON(await deriveKey("wrong", salt), sealed)).rejects.toThrow();
  });
});

describe("change passphrase", () => {
  it("re-encrypts records for the new key only", async () => {
    const oldKey = await deriveKey("old passphrase", randomBytes(16));
    const newKey = await deriveKey("new passphrase", randomBytes(16));
    const recs = new Map([["profile", await sealJSON(oldKey, { name: "Ravi" })]]);
    const out = await reencrypt(recs, oldKey, newKey);
    expect(await openJSON(newKey, out.get("profile")!)).toEqual({ name: "Ravi" });
    await expect(openJSON(oldKey, out.get("profile")!)).rejects.toThrow();
    await expect(reencrypt(recs, newKey, oldKey)).rejects.toThrow(); // wrong old key: fails before any write
  });
});

describe("LLM fallback", () => {
  const good = JSON.stringify({ mappings: [{ selector: "#a", profileKey: "personal.dob", transform: "none", confidence: 0.9, reason: "x" }] });
  const settings = {
    order: ["gemini", "openai"] as const,
    providers: { gemini: { apiKey: "k", model: "m" }, openai: { apiKey: "k", model: "m" } },
  };

  it("retries invalid JSON once, then falls back to next provider", async () => {
    const calls: string[] = [];
    const r = await runStructured({ ...settings, order: [...settings.order] }, "s", "u", {}, MappingResponseSchema, async (id) => {
      calls.push(id);
      if (id === "gemini") return JSON.stringify({ mappings: [{ selector: 1 }] });
      return good;
    });
    expect(calls).toEqual(["gemini", "gemini", "openai"]);
    expect(r.provider).toBe("openai");
  });

  it("waits and retries same provider on 503 before falling back", async () => {
    BUSY_RETRY_DELAYS_MS.splice(0, 2, 1, 1);
    const calls: string[] = [];
    const r = await runStructured({ ...settings, order: [...settings.order] }, "s", "u", {}, MappingResponseSchema, async (id) => {
      calls.push(id);
      if (calls.length < 3) throw new Error("503: This model is currently experiencing high demand.");
      return good;
    });
    expect(calls).toEqual(["gemini", "gemini", "gemini"]);
    expect(r.provider).toBe("gemini");
    await expect(
      runStructured({ order: ["gemini"], providers: settings.providers }, "s", "u", {}, MappingResponseSchema, async () => {
        throw new Error("503: busy");
      }),
    ).rejects.toThrow(/overloaded/);
  });

  it("reports all errors when every provider fails", async () => {
    await expect(
      runStructured({ ...settings, order: [...settings.order] }, "s", "u", {}, MappingResponseSchema, async (id) => {
        throw new Error(`${id} down`);
      }),
    ).rejects.toThrow(/gemini: gemini down[\s\S]*openai: openai down/);
  });

  it("parses AI upload spec with null dimensions", async () => {
    const r = await parseUploadSpec({ order: ["gemini"], providers: settings.providers }, "JPG 20-50 KB", async () =>
      JSON.stringify({ format: "jpg", minKB: 20, maxKB: 50, widthPx: null, heightPx: null }),
    );
    expect(r.value).toEqual({ format: "jpg", minKB: 20, maxKB: 50, widthPx: undefined, heightPx: undefined });
  });

  it("converts nullable types for Gemini", () => {
    expect(toGeminiSchema({ type: "object", additionalProperties: false, properties: { a: { type: ["string", "null"] } } })).toEqual({
      type: "object",
      properties: { a: { type: "string", nullable: true } },
    });
  });
});
