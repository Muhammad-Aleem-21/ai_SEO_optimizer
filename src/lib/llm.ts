import { z } from "zod";

// One function the whole app uses: llmJSON(messages, zodSchema).
// It tries the primary provider, validates the JSON against the schema, and
// automatically falls back to the other provider on rate limits, errors or
// invalid output. Both providers are called over plain HTTP (no SDK needed).

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
type Provider = "groq" | "gemini";

export function extractJSON(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {}
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {}
  }
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(t.slice(start, end + 1));
    } catch {}
  }
  throw new Error("Model did not return valid JSON");
}

async function callGroq(messages: ChatMessage[], temperature: number): Promise<string> {
  const key = process.env.GROQ_API_KEY!;
  const model = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  const body: Record<string, unknown> = {
    model,
    messages,
    temperature,
    response_format: { type: "json_object" },
  };
  if (model.includes("gpt-oss")) body.reasoning_effort = "low";

  const send = (b: Record<string, unknown>) =>
    fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(b),
      signal: AbortSignal.timeout(45_000),
    });

  let res = await send(body);
  if (res.status === 400) {
    // Some models reject JSON mode / reasoning_effort. Retry plain; extractJSON handles the output.
    const plain = { ...body };
    delete plain.response_format;
    delete plain.reasoning_effort;
    res = await send(plain);
  }
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? "";
}

async function callGemini(messages: ChatMessage[], temperature: number): Promise<string> {
  const key = process.env.GOOGLE_API_KEY!;
  const model = process.env.GEMINI_MODEL || "gemini-flash-latest";
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { temperature, responseMimeType: "application/json" },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const parts: { text?: string }[] = data.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? "").join("");
}

export async function llmJSON<S extends z.ZodType>(
  messages: ChatMessage[],
  schema: S,
  temperature = 0.4
): Promise<{ data: z.output<S>; provider: Provider }> {
  const order: Provider[] = process.env.PRIMARY_LLM === "gemini" ? ["gemini", "groq"] : ["groq", "gemini"];
  const errors: string[] = [];

  for (const provider of order) {
    const hasKey = provider === "groq" ? process.env.GROQ_API_KEY : process.env.GOOGLE_API_KEY;
    if (!hasKey) continue;
    try {
      const raw = await (provider === "groq" ? callGroq : callGemini)(messages, temperature);
      const parsed = schema.safeParse(extractJSON(raw));
      if (parsed.success) return { data: parsed.data, provider };
      const why = parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
        .join("; ");
      errors.push(`${provider}: invalid output (${why})`);
    } catch (e) {
      errors.push(`${provider}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (errors.length === 0) {
    throw new Error("No AI key configured. Add GROQ_API_KEY and/or GEMINI_API_KEY to .env.local");
  }
  throw new Error(`AI request failed. ${errors.join(" | ")}`);
}
