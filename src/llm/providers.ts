// Three providers behind one call: complete(system, user, jsonSchema) -> JSON text. Plain fetch, no SDKs.
export type ProviderId = "anthropic" | "openai" | "gemini";
export const PROVIDERS: { id: ProviderId; label: string }[] = [
  { id: "anthropic", label: "Anthropic Claude" },
  { id: "openai", label: "OpenAI" },
  { id: "gemini", label: "Google Gemini" },
];

export interface ProviderConfig {
  apiKey: string;
  model: string;
}

type JSONSchema = Record<string, unknown>;

async function check(res: Response): Promise<any> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status}: ${body?.error?.message ?? res.statusText}`);
  return body;
}

const anthropicHeaders = (key: string) => ({
  "x-api-key": key,
  "anthropic-version": "2023-06-01",
  "anthropic-dangerous-direct-browser-access": "true", // required for calls from a browser context
  "content-type": "application/json",
});

/** Gemini responseSchema is an OpenAPI subset: no type arrays, no additionalProperties. */
export function toGeminiSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(toGeminiSchema);
  if (!s || typeof s !== "object") return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === "additionalProperties") continue;
    if (k === "type" && Array.isArray(v)) {
      out.type = v.find((t) => t !== "null");
      if (v.includes("null")) out.nullable = true;
    } else out[k] = toGeminiSchema(v);
  }
  return out;
}

export async function complete(id: ProviderId, cfg: ProviderConfig, system: string, user: string, schema: JSONSchema): Promise<string> {
  if (id === "anthropic") {
    // Forced tool call = guaranteed JSON object shaped by input_schema.
    const body = await check(
      await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: anthropicHeaders(cfg.apiKey),
        body: JSON.stringify({
          model: cfg.model,
          max_tokens: 16000,
          system,
          messages: [{ role: "user", content: user }],
          tools: [{ name: "answer", description: "Return the answer", input_schema: schema }],
          tool_choice: { type: "tool", name: "answer" },
        }),
      }),
    );
    const tool = body.content?.find((c: any) => c.type === "tool_use");
    if (!tool) throw new Error("No tool_use in response");
    return JSON.stringify(tool.input);
  }
  if (id === "openai") {
    const body = await check(
      await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: cfg.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } },
        }),
      }),
    );
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error(body.choices?.[0]?.message?.refusal ?? "Empty response");
    return content;
  }
  const body = await check(
    await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": cfg.apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: toGeminiSchema(schema) },
      }),
    }),
  );
  const text = body.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("");
  if (!text) throw new Error(`Empty response (${body.candidates?.[0]?.finishReason ?? "no candidates"})`);
  return text;
}

/** Live model list from the provider, so no model names are hard-coded. */
export async function listModels(id: ProviderId, apiKey: string): Promise<string[]> {
  if (id === "anthropic") {
    const b = await check(await fetch("https://api.anthropic.com/v1/models?limit=100", { headers: anthropicHeaders(apiKey) }));
    return b.data.map((m: any) => m.id);
  }
  if (id === "openai") {
    const b = await check(await fetch("https://api.openai.com/v1/models", { headers: { authorization: `Bearer ${apiKey}` } }));
    // Drop embedding/audio/image models; keep chat-capable families.
    return b.data
      .map((m: any) => m.id as string)
      .filter((m: string) => /^(gpt|o\d|chatgpt)/.test(m) && !/(audio|realtime|image|tts|transcribe|search)/.test(m))
      .sort();
  }
  const b = await check(
    await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": apiKey } }),
  );
  return b.models
    .filter((m: any) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m: any) => (m.name as string).replace(/^models\//, ""));
}
