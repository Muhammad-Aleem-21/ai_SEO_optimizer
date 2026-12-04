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

const geminiApiKey = () => process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;

async function callGroq(messages: ChatMessage[], temperature: number, timeoutMs: number): Promise<string> {
  const key = process.env.GROQ_API_KEY!;
  const model = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  const body: Record<string, unknown> = {
    model,
    messages,
    temperature,
    response_format: { type: "json_object" },
  };
  if (model.includes("gpt-oss")) body.reasoning_effort = "low";

  const deadline = Date.now() + timeoutMs;
  const send = (b: Record<string, unknown>) =>
    fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(b),
      signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())),
    });

  let res = await send(body);
  if (res.status === 400 && deadline - Date.now() > 1500) {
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

async function callGemini(messages: ChatMessage[], temperature: number, timeoutMs: number): Promise<string> {
  const key = geminiApiKey()!;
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
    signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const parts: { text?: string }[] = data.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? "").join("");
}

export async function llmJSON<S extends z.ZodType>(
  messages: ChatMessage[],
  schema: S,
  temperature = 0.4,
  timeoutMs = 20_000
): Promise<{ data: z.output<S>; provider: Provider }> {
  const order: Provider[] = process.env.PRIMARY_LLM === "gemini" ? ["gemini", "groq"] : ["groq", "gemini"];
  const available = order.filter((p) => (p === "groq" ? process.env.GROQ_API_KEY : geminiApiKey()));
  if (available.length === 0) {
    throw new Error("No AI key configured. Add GROQ_API_KEY and/or GOOGLE_API_KEY to .env.local");
  }

  const errors: string[] = [];
  const deadline = Date.now() + timeoutMs;

  for (let i = 0; i < available.length; i++) {
    const provider = available[i];
    const left = deadline - Date.now();
    if (left < 1500) break;
    // Reserve part of the budget for the fallback provider in case the primary stalls.
    const attemptTimeout = i < available.length - 1 ? Math.max(4000, Math.floor(left * 0.6)) : left;
    try {
      const raw = await (provider === "groq" ? callGroq : callGemini)(messages, temperature, attemptTimeout);
      const parsed = schema.safeParse(extractJSON(raw));
      if (parsed.success) return { data: parsed.data, provider };
      const why = parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ");
      errors.push(`${provider}: invalid output (${why})`);
    } catch (e) {
      errors.push(`${provider}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  throw new Error(`AI request failed. ${errors.join(" | ")}`);
}
