import { z } from "zod";
import { llmJSON, type ChatMessage } from "@/lib/llm";
import { parsePastedContent } from "@/lib/seo";
import {
  LIMITS,
  type AgentInput,
  type Check,
  type KeywordStat,
  type PageData,
  type SuggestionType,
  type TraceStep,
  type Weakness,
} from "@/lib/types";
import { AGENT_SYSTEM, INFER_SYSTEM, REWRITE_SYSTEM, WRITER_SYSTEM, agentTask, inferPrompt, rewritePrompt, writerPrompt } from "./prompts";
import { TOOL_NAMES, runTool, type ToolContext, type ToolName } from "./tools";

const MAX_TOOL_STEPS = 5; // safety cap for the tool loop
const MAX_FIXES = 2; // how many times the critic may send work back to the writer

// ---------- schemas that validate everything the model returns ----------

const lower = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : v);

const StepSchema = z.object({
  thought: z.string().default(""),
  action: z.preprocess(lower, z.enum(["tool", "finish"])),
  tool: z.enum(TOOL_NAMES).optional(),
});

const WriterSchema = z.object({
  weaknesses: z
    .array(
      z.object({
        severity: z.preprocess(lower, z.enum(["high", "medium", "low"]).catch("medium")),
        issue: z.string(),
        fix: z.string(),
      })
    )
    .default([]),
  titles: z.array(z.string()).min(1),
  metaDescriptions: z.array(z.string()).min(1),
  headings: z.array(z.object({ level: z.preprocess(lower, z.enum(["h1", "h2", "h3"])), text: z.string() })).min(1),
  keywordSuggestions: z.array(z.string()).default([]),
  contentRecommendations: z.array(z.string()).default([]),
});
type WriterOutput = z.output<typeof WriterSchema>;

const RewriteSchema = z.object({ text: z.string().trim().min(3) });

const InferSchema = z.object({
  primaryKeyword: z.string().trim().min(2),
  relatedKeywords: z.array(z.string().trim().min(1)).default([]),
});

// ---------- critic: deterministic rules, no AI involved ----------

const includesKw = (text: string, kw: string) => text.toLowerCase().includes(kw.trim().toLowerCase());

function titleProblems(t: string, target: string, tag = "Title"): string[] {
  const p: string[] = [];
  if (t.length < LIMITS.titleMin || t.length > LIMITS.titleMax) {
    p.push(`${tag} "${t}" is ${t.length} characters; it must be ${LIMITS.titleMin}-${LIMITS.titleMax}.`);
  }
  if (!includesKw(t, target)) p.push(`${tag} "${t}" must contain the keyword "${target}".`);
  return p;
}

function metaProblems(m: string, target: string, tag = "Meta description"): string[] {
  const p: string[] = [];
  if (m.length < LIMITS.metaMin || m.length > LIMITS.metaMax) {
    p.push(`${tag} "${m}" is ${m.length} characters; it must be ${LIMITS.metaMin}-${LIMITS.metaMax}.`);
  }
  if (!includesKw(m, target)) p.push(`${tag} "${m}" must contain the keyword "${target}".`);
  return p;
}

export function critique(out: WriterOutput, target: string): string[] {
  const problems: string[] = [];
  out.titles.forEach((t, i) => problems.push(...titleProblems(t, target, `Title ${i + 1}`)));
  out.metaDescriptions.forEach((m, i) => problems.push(...metaProblems(m, target, `Meta description ${i + 1}`)));
  const h1s = out.headings.filter((h) => h.level === "h1");
  if (h1s.length !== 1) problems.push(`"headings" must contain exactly one h1 (found ${h1s.length}).`);
  else if (!includesKw(h1s[0].text, target)) problems.push(`The h1 must contain the keyword "${target}".`);
  return problems;
}

function singleProblems(type: SuggestionType, label: string, text: string, target: string): string[] {
  if (type === "title") return titleProblems(text, target);
  if (type === "meta") return metaProblems(text, target);
  if (type === "heading" && label === "H1" && !includesKw(text, target)) {
    return [`The H1 must contain the keyword "${target}".`];
  }
  return [];
}

// ---------- result types ----------

export interface NewSuggestion {
  type: SuggestionType;
  label: string;
  original: string;
  text: string;
  saved: boolean;
}

export interface AgentResult {
  targetKeyword: string;
  relatedKeywords: string[];
  page: PageData;
  keywords: KeywordStat[];
  checks: Check[];
  score: number;
  weaknesses: Weakness[];
  suggestions: NewSuggestion[];
  trace: TraceStep[];
  providers: string[];
}

function toSuggestions(out: WriterOutput): NewSuggestion[] {
  const make = (type: SuggestionType, label: string, text: string): NewSuggestion => ({
    type,
    label,
    original: text.trim(),
    text: text.trim(),
    saved: false,
  });
  return [
    ...out.titles.map((t) => make("title", "Title", t)),
    ...out.metaDescriptions.map((m) => make("meta", "Meta description", m)),
    ...out.headings.map((h) => make("heading", h.level.toUpperCase(), h.text)),
    ...out.keywordSuggestions.map((k) => make("keyword", "Keyword tip", k)),
    ...out.contentRecommendations.map((c) => make("content", "Content tip", c)),
  ].filter((s) => s.text.length > 0);
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- the agent ----------

export async function runAgent(input: AgentInput, emit: (s: TraceStep) => void = () => {}): Promise<AgentResult> {
  const trace: TraceStep[] = [];
  const providers = new Set<string>();
  const log = (step: string, detail: string) => {
    const s: TraceStep = { step, detail, at: new Date().toISOString() };
    trace.push(s);
    emit(s);
  };

  const ctx: ToolContext = {
    input,
    page: input.inputType === "text" ? parsePastedContent(input.content ?? "") : null,
    keywords: null,
    checks: null,
  };
  const kwNote = input.targetKeyword.trim() ? ` for "${input.targetKeyword}"` : " (no keyword given, one will be detected)";
  log("start", input.inputType === "url" ? `Auditing ${input.url}${kwNote}` : `Auditing pasted content${kwNote}`);

  // STEP 1 - tool loop: the model chooses which tool to call, we run it, and feed the result back.
  const done = new Set<ToolName>();

  const exec = async (tool: ToolName, kind: "tool" | "auto") => {
    try {
      const observation = await runTool(tool, ctx);
      done.add(tool);
      log(kind, `${tool}: ${observation.split("\n")[0]}`);
      return observation;
    } catch (e) {
      if (tool === "fetch_page") {
        throw new Error(`Could not fetch the page: ${errMsg(e)}. Try pasting the page content instead.`);
      }
      const m = `${tool} failed: ${errMsg(e)}`;
      log("warn", m);
      return m;
    }
  };

  // No target keyword given? Load the page first, then let the AI infer one.
  if (!input.targetKeyword.trim()) {
    if (input.inputType === "url") await exec("fetch_page", "auto");
    const p = ctx.page;
    if (!p) throw new Error("The page could not be loaded.");
    try {
      const r = await llmJSON(
        [{ role: "system", content: INFER_SYSTEM }, { role: "user", content: inferPrompt(p) }],
        InferSchema,
        0.2
      );
      providers.add(r.provider);
      input.targetKeyword = r.data.primaryKeyword;
      if (input.relatedKeywords.length === 0) input.relatedKeywords = r.data.relatedKeywords.slice(0, 6);
      log("think", `No keyword was given. Detected target keyword "${input.targetKeyword}"${input.relatedKeywords.length ? ` and related: ${input.relatedKeywords.join(", ")}` : ""}.`);
    } catch (e) {
      input.targetKeyword = (p.h1[0] || p.title || p.text.split(/\s+/).slice(0, 4).join(" ") || "page").slice(0, 80);
      log("warn", `Could not detect a keyword with AI (${errMsg(e).slice(0, 100)}). Using "${input.targetKeyword}" from the page.`);
    }
  }

  const messages: ChatMessage[] = [
    { role: "system", content: AGENT_SYSTEM },
    { role: "user", content: agentTask(input, ctx.page) },
  ];

  for (let i = 0; i < MAX_TOOL_STEPS; i++) {
    let step: z.output<typeof StepSchema>;
    try {
      const r = await llmJSON(messages, StepSchema, 0.2);
      step = r.data;
      providers.add(r.provider);
    } catch (e) {
      log("warn", `Planner unavailable (${errMsg(e).slice(0, 160)}). Using the default tool order.`);
      break;
    }
    if (step.thought) log("think", step.thought);
    if (step.action === "finish") break;

    messages.push({ role: "assistant", content: JSON.stringify(step) });
    if (!step.tool) {
      messages.push({ role: "user", content: 'You must name a tool, or reply {"action":"finish"}.' });
    } else if (done.has(step.tool)) {
      messages.push({ role: "user", content: `${step.tool} already ran. Call a different tool or finish.` });
    } else {
      const observation = await exec(step.tool, "tool");
      messages.push({ role: "user", content: `Observation from ${step.tool}:\n${observation}\nWhat next?` });
    }
  }

  // Guarantee the data the writer needs exists, even if the planner stopped early or failed.
  const required: ToolName[] = input.inputType === "url" ? ["fetch_page", "keyword_stats", "technical_check"] : ["keyword_stats", "technical_check"];
  for (const tool of required) {
    if (!done.has(tool)) await exec(tool, "auto");
  }
  if (!ctx.page || !ctx.keywords || !ctx.checks) {
    throw new Error("The audit could not collect enough data about the page.");
  }
  const page = ctx.page;
  const keywords = ctx.keywords;
  const checks = ctx.checks;

  // STEP 2 - writer: drafts titles, meta descriptions, headings and recommendations.
  const write = async (fix?: { previous: WriterOutput; problems: string[] }) => {
    const msgs: ChatMessage[] = [
      { role: "system", content: WRITER_SYSTEM },
      { role: "user", content: writerPrompt(input, page, keywords, checks.checks) },
    ];
    if (fix) {
      msgs.push(
        { role: "assistant", content: JSON.stringify(fix.previous) },
        { role: "user", content: `A reviewer found these problems:\n- ${fix.problems.join("\n- ")}\nReturn the complete corrected JSON object.` }
      );
    }
    const r = await llmJSON(msgs, WriterSchema, 0.5);
    providers.add(r.provider);
    return r.data;
  };

  log("write", "Drafting titles, meta descriptions, headings and recommendations");
  let out = await write();

  // STEP 3 - critic: verify the hard rules; send the draft back to the writer if it fails.
  let problems = critique(out, input.targetKeyword);
  for (let attempt = 1; problems.length > 0 && attempt <= MAX_FIXES; attempt++) {
    log("critic", `Found ${problems.length} problem(s), e.g. ${problems[0]} Asking the writer to fix it (attempt ${attempt}/${MAX_FIXES}).`);
    try {
      out = await write({ previous: out, problems });
    } catch (e) {
      log("warn", `Rewrite failed (${errMsg(e).slice(0, 120)}); keeping the previous draft.`);
      break;
    }
    problems = critique(out, input.targetKeyword);
  }
  log("critic", problems.length ? `Accepted with ${problems.length} remaining warning(s).` : "All title, meta and heading rules passed.");
  log("done", `Audit complete. SEO score ${checks.score}/100.`);

  return {
    targetKeyword: input.targetKeyword,
    relatedKeywords: input.relatedKeywords,
    page,
    keywords,
    checks: checks.checks,
    score: checks.score,
    weaknesses: out.weaknesses,
    suggestions: toSuggestions(out),
    trace,
    providers: [...providers],
  };
}

// ---------- regenerate a single suggestion (human-in-the-loop) ----------

export async function regenerateOne(a: {
  page: Pick<PageData, "title" | "metaDescription" | "h1" | "text">;
  target: string;
  related: string[];
  type: SuggestionType;
  label: string;
  current: string;
  instruction?: string;
}): Promise<{ text: string; provider: string }> {
  const base: ChatMessage[] = [
    { role: "system", content: REWRITE_SYSTEM },
    { role: "user", content: rewritePrompt(a) },
  ];
  let msgs = base;
  let text = a.current;
  let provider = "";
  for (let i = 0; i <= MAX_FIXES; i++) {
    const r = await llmJSON(msgs, RewriteSchema, 0.8);
    text = r.data.text;
    provider = r.provider;
    const problems = singleProblems(a.type, a.label, text, a.target);
    if (problems.length === 0) break;
    msgs = [
      ...base,
      { role: "assistant", content: JSON.stringify({ text }) },
      { role: "user", content: `Problems:\n- ${problems.join("\n- ")}\nReturn corrected JSON: {"text": "..."}` },
    ];
  }
  return { text, provider };
}
