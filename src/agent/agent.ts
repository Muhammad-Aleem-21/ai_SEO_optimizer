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

const MAX_FIXES = 2; // how many times the critic may send work back to the writer
const AUDIT_BUDGET_MS = 46_000; // stay well below Vercel's 60s function timeout, leaving room for DB save
const CANONICAL_TOOLS: ToolName[] = ["fetch_page", "keyword_stats", "technical_check"];

// ---------- schemas that validate everything the model returns ----------

const lower = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : v);

const PlanSchema = z.object({
  thought: z.string().default(""),
  tools: z.array(z.enum(TOOL_NAMES)).default([]),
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
  confidence: z.coerce.number().finite().default(0.75),
  relatedKeywords: z.array(z.string().trim().min(1)).default([]),
});

// ---------- critic: deterministic rules, no AI involved ----------

export interface CritiqueContext {
  checks?: Check[];
  page?: Pick<PageData, "source" | "title" | "metaDescription" | "h1" | "h2" | "text" | "wordCount" | "images" | "imagesMissingAlt">;
  related?: string[];
  siblings?: string[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function countKeyword(text: string, kw: string): number {
  const parts = kw.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 0;
  const pattern = parts.map(escapeRe).join("\\s+");
  if (/[\p{L}\p{N}]/u.test(kw)) {
    return (text.match(new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "giu")) ?? []).length;
  }
  return text.toLowerCase().includes(kw.trim().toLowerCase()) ? 1 : 0;
}

const normText = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const hasPlaceholder = (s: string) => /\[(?:your|target|primary|brand|keyword)[^\]]*\]|<title>|lorem ipsum|\bTODO\b/i.test(s);
const hasUnsupportedGoogleClaim = (s: string) =>
  /\b(?:official google (?:ranking )?requirement|google (?:requires|mandates|officially requires))\b/i.test(s);

function pageTopicTerms(page: NonNullable<CritiqueContext["page"]>, target: string): Set<string> {
  const targetTokens = new Set(target.toLowerCase().split(/\s+/).filter(Boolean));
  const raw = [page.title, ...page.h1, ...page.h2, page.text.slice(0, 3000)].join(" ").toLowerCase();
  const matches = raw.match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  return new Set(matches.filter((w) => !targetTokens.has(w)));
}

function titleProblems(t: string, target: string, tag = "Title"): string[] {
  const p: string[] = [];
  if (t.length < LIMITS.titleMin || t.length > LIMITS.titleMax) {
    p.push(`${tag} "${t}" is ${t.length} characters; it must be ${LIMITS.titleMin}-${LIMITS.titleMax}.`);
  }
  const kwCount = countKeyword(t, target);
  if (kwCount === 0) p.push(`${tag} "${t}" must contain the keyword "${target}" naturally.`);
  else if (kwCount > 1) p.push(`${tag} "${t}" repeats "${target}" ${kwCount} times (avoid keyword stuffing).`);
  if (hasPlaceholder(t)) p.push(`${tag} "${t}" contains placeholder text.`);
  return p;
}

function metaProblems(m: string, target: string, tag = "Meta description", ctx?: CritiqueContext): string[] {
  const p: string[] = [];
  if (m.length < LIMITS.metaMin || m.length > LIMITS.metaMax) {
    p.push(`${tag} "${m}" is ${m.length} characters; it must be ${LIMITS.metaMin}-${LIMITS.metaMax}.`);
  }
  const kwCount = countKeyword(m, target);
  if (kwCount === 0) p.push(`${tag} "${m}" must contain the keyword "${target}" naturally.`);
  else if (kwCount > 2) p.push(`${tag} "${m}" repeats "${target}" ${kwCount} times (avoid keyword stuffing).`);
  if (hasPlaceholder(m)) p.push(`${tag} "${m}" contains placeholder text.`);
  if (hasUnsupportedGoogleClaim(m)) p.push(`${tag} makes an unsupported claim about Google requirements.`);
  if (ctx?.page && ctx.page.wordCount >= 30) {
    const terms = pageTopicTerms(ctx.page, target);
    if (terms.size >= 8) {
      const mTokens = (m.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).some((w) => terms.has(w));
      if (!mTokens) p.push(`${tag} does not appear grounded in the actual page content.`);
    }
  }
  return p;
}

function checkWeaknessConsistency(weaknesses: WriterOutput["weaknesses"], ctx?: CritiqueContext): string[] {
  const p: string[] = [];
  const byKey = new Map((ctx?.checks ?? []).map((c) => [c.key, c]));
  const passed = (key: string) => {
    const c = byKey.get(key);
    return !!c && c.applicable && c.pass;
  };
  const notApplicable = (key: string) => {
    const c = byKey.get(key);
    return !!c && !c.applicable;
  };

  for (const w of weaknesses) {
    const text = `${w.issue} ${w.fix}`;
    if (hasUnsupportedGoogleClaim(text)) {
      p.push(`Weakness "${w.issue}" makes an unsupported claim about official Google requirements.`);
    }
    if (passed("title_present") && /\b(?:missing|no|empty|lacks)\b.*\btitle\b/i.test(w.issue)) {
      p.push(`Weakness "${w.issue}" contradicts deterministic check: title_present passed.`);
    }
    if (passed("meta_present") && /\b(?:missing|no|empty|lacks)\b.*\bmeta description\b/i.test(w.issue)) {
      p.push(`Weakness "${w.issue}" contradicts deterministic check: meta_present passed.`);
    }
    if (passed("h1_present") && /\b(?:missing|no|empty|lacks)\b.*\bh1\b/i.test(w.issue)) {
      p.push(`Weakness "${w.issue}" contradicts deterministic check: h1_present passed.`);
    }
    if ((passed("image_alt") || notApplicable("image_alt")) && /\b(?:missing|without|lacks)\b.*\balt\b/i.test(w.issue)) {
      p.push(`Weakness "${w.issue}" contradicts deterministic check: image_alt is ${notApplicable("image_alt") ? "not applicable" : "passing"}.`);
    }
    if (passed("word_count") && /\b(?:fewer than|less than|under|below)\s+300\s+words\b/i.test(w.issue)) {
      p.push(`Weakness "${w.issue}" contradicts deterministic check: word_count passed.`);
    }
    if ((passed("internal_links") || notApplicable("internal_links")) && /\b(?:no|fewer than 2|missing)\b.*\binternal links?\b/i.test(w.issue)) {
      p.push(`Weakness "${w.issue}" contradicts deterministic check: internal_links is ${notApplicable("internal_links") ? "not applicable" : "passing"}.`);
    }
  }
  return p;
}

export function critique(out: WriterOutput, target: string, ctx?: CritiqueContext): string[] {
  const problems: string[] = [];

  if (out.titles.length < 3) problems.push(`Provide 3 unique titles (found ${out.titles.length}).`);
  const seenTitles = new Set<string>();
  out.titles.forEach((t, i) => {
    problems.push(...titleProblems(t, target, `Title ${i + 1}`));
    const key = normText(t);
    if (seenTitles.has(key)) problems.push(`Title ${i + 1} duplicates another title; all 3 titles must be unique.`);
    seenTitles.add(key);
  });

  if (out.metaDescriptions.length < 3) problems.push(`Provide 3 unique meta descriptions (found ${out.metaDescriptions.length}).`);
  const seenMetas = new Set<string>();
  out.metaDescriptions.forEach((m, i) => {
    problems.push(...metaProblems(m, target, `Meta description ${i + 1}`, ctx));
    const key = normText(m);
    if (seenMetas.has(key)) problems.push(`Meta description ${i + 1} duplicates another option; all 3 must be unique.`);
    seenMetas.add(key);
  });

  const h1s = out.headings.filter((h) => h.level === "h1");
  if (h1s.length !== 1) problems.push(`"headings" must contain exactly one h1 (found ${h1s.length}).`);
  else {
    const h1Kw = countKeyword(h1s[0].text, target);
    if (h1Kw === 0) problems.push(`The h1 must contain the keyword "${target}" naturally.`);
    else if (h1Kw > 1) problems.push(`The h1 repeats "${target}" ${h1Kw} times (avoid keyword stuffing).`);
  }
  if (out.headings[0] && out.headings[0].level !== "h1") {
    problems.push(`Heading outline must start with the H1 heading before any H2/H3.`);
  }
  let seenH2 = false;
  let hierarchyWarned = false;
  const seenHeadings = new Set<string>();
  for (const h of out.headings) {
    if (h.level === "h2") seenH2 = true;
    else if (h.level === "h3" && !seenH2 && !hierarchyWarned) {
      problems.push(`Heading "${h.text}" is an H3 before any H2; keep a logical H1 -> H2 -> H3 hierarchy.`);
      hierarchyWarned = true;
    }
    const key = normText(h.text);
    if (seenHeadings.has(key)) {
      problems.push(`Heading "${h.text}" is duplicated; remove repetitive headings.`);
    }
    seenHeadings.add(key);
  }
  if ((ctx?.page?.wordCount ?? 100) >= 100 && !out.headings.some((h) => h.level === "h2")) {
    problems.push(`Heading outline should include at least one H2 subheading.`);
  }

  const failedCount = (ctx?.checks ?? []).filter((c) => c.applicable && !c.pass).length;
  if (failedCount > 0 && out.weaknesses.length < Math.min(3, failedCount)) {
    problems.push(`Provide at least ${Math.min(3, failedCount)} weaknesses grounded in the failed checks.`);
  }
  if (out.weaknesses.length > 6) problems.push(`Provide at most 6 weaknesses.`);
  problems.push(...checkWeaknessConsistency(out.weaknesses, ctx));

  if (out.keywordSuggestions.length < 4) problems.push(`Provide 4-6 keywordSuggestions (found ${out.keywordSuggestions.length}).`);
  if (out.contentRecommendations.length < 4) problems.push(`Provide 4-6 contentRecommendations (found ${out.contentRecommendations.length}).`);

  [...out.keywordSuggestions, ...out.contentRecommendations].forEach((tip) => {
    if (countKeyword(tip, target) >= 3) problems.push(`Suggestion "${tip.slice(0, 60)}" contains excessive keyword repetition.`);
    if (hasPlaceholder(tip)) problems.push(`Suggestion "${tip.slice(0, 60)}" contains placeholder text.`);
    if (hasUnsupportedGoogleClaim(tip)) problems.push(`Suggestion "${tip.slice(0, 60)}" makes an unsupported claim about Google requirements.`);
  });

  return problems;
}

function singleProblems(type: SuggestionType, label: string, text: string, target: string, ctx?: CritiqueContext): string[] {
  const p: string[] = [];
  if (type === "title") p.push(...titleProblems(text, target));
  else if (type === "meta") p.push(...metaProblems(text, target, "Meta description", ctx));
  else if (type === "heading" && label === "H1") {
    const kwCount = countKeyword(text, target);
    if (kwCount === 0) p.push(`The H1 must contain the keyword "${target}" naturally.`);
    else if (kwCount > 1) p.push(`The H1 repeats "${target}" ${kwCount} times (avoid keyword stuffing).`);
  } else {
    if (countKeyword(text, target) >= 3) p.push(`Avoid repeating "${target}" excessively (keyword stuffing).`);
    if (hasPlaceholder(text)) p.push(`Remove template placeholder text.`);
    if (hasUnsupportedGoogleClaim(text)) p.push(`Do not claim tool guidelines are official Google ranking requirements.`);
  }
  if (ctx?.siblings?.some((s) => normText(s) === normText(text))) {
    p.push(`The new option must be unique and different from the current/existing options.`);
  }
  return p;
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
  keywordConfidence?: number;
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
  const deadline = Date.now() + AUDIT_BUDGET_MS;
  const remaining = () => Math.max(0, deadline - Date.now());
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

  // STEP 1 - plan & execute tools within the time budget.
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
  let keywordConfidence: number | undefined;
  if (!input.targetKeyword.trim()) {
    if (input.inputType === "url") await exec("fetch_page", "auto");
    const p = ctx.page;
    if (!p) throw new Error("The page could not be loaded.");
    const hasContent = p.wordCount > 0 || p.title.length > 0 || p.metaDescription.length > 0 || p.h1.length > 0;
    if (!hasContent) {
      input.targetKeyword = "page";
      keywordConfidence = 0.1;
      log("warn", `Page content is empty; defaulting target keyword to "${input.targetKeyword}".`);
    } else {
      try {
        const r = await llmJSON(
          [{ role: "system", content: INFER_SYSTEM }, { role: "user", content: inferPrompt(p) }],
          InferSchema,
          0.2,
          Math.min(10_000, Math.max(4_000, remaining() - 22_000))
        );
        providers.add(r.provider);
        input.targetKeyword = r.data.primaryKeyword;
        const rawConf = r.data.confidence > 1 ? r.data.confidence / 100 : r.data.confidence;
        keywordConfidence = Math.round(Math.min(1, Math.max(0, rawConf)) * 100) / 100;
        if (input.relatedKeywords.length === 0) {
          const seen = new Set<string>([normText(input.targetKeyword)]);
          input.relatedKeywords = r.data.relatedKeywords
            .filter((k) => {
              const key = normText(k);
              if (!key || seen.has(key)) return false;
              seen.add(key);
              return true;
            })
            .slice(0, 6);
        }
        log(
          "think",
          `Detected target keyword "${input.targetKeyword}" (${Math.round(keywordConfidence * 100)}% confidence)${input.relatedKeywords.length ? ` and related: ${input.relatedKeywords.join(", ")}` : ""}.`
        );
      } catch (e) {
        input.targetKeyword = (p.h1[0] || p.title || p.text.split(/\s+/).slice(0, 4).join(" ") || "page").slice(0, 80);
        keywordConfidence = 0.3;
        log("warn", `Could not detect a keyword with AI (${errMsg(e).slice(0, 100)}). Using "${input.targetKeyword}" from the page.`);
      }
    }
  }

  // Single-turn planner: cuts 3-4 sequential LLM round-trips while keeping canonical execution order.
  if (remaining() > 22_000) {
    try {
      const r = await llmJSON(
        [
          { role: "system", content: AGENT_SYSTEM },
          { role: "user", content: agentTask(input, ctx.page) },
        ],
        PlanSchema,
        0.2,
        Math.min(8_000, Math.max(3_000, remaining() - 20_000))
      );
      providers.add(r.provider);
      if (r.data.thought) log("think", r.data.thought);
      const planned = r.data.tools.length > 0 ? r.data.tools : r.data.tool ? [r.data.tool] : [];
      const ordered = CANONICAL_TOOLS.filter((t) => planned.includes(t));
      for (const tool of ordered) {
        if (!done.has(tool)) await exec(tool, "tool");
      }
    } catch (e) {
      log("warn", `Planner unavailable (${errMsg(e).slice(0, 160)}). Using the default tool order.`);
    }
  }

  // Guarantee the data the writer needs exists in canonical order before invoking the writer.
  const required: ToolName[] = input.inputType === "url" ? CANONICAL_TOOLS : ["keyword_stats", "technical_check"];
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
  const write = async (fix?: { previous: WriterOutput; problems: string[] }, timeoutMs = 20_000) => {
    const msgs: ChatMessage[] = [
      { role: "system", content: WRITER_SYSTEM },
      { role: "user", content: writerPrompt(input, page, keywords, checks.checks) },
    ];
    if (fix) {
      msgs.push(
        { role: "assistant", content: JSON.stringify(fix.previous) },
        { role: "user", content: `A reviewer found these problems:\n- ${fix.problems.join("\n- ")}\nReturn the complete corrected JSON object fixing every problem.` }
      );
    }
    const r = await llmJSON(msgs, WriterSchema, 0.5, timeoutMs);
    providers.add(r.provider);
    return r.data;
  };

  log("write", "Drafting titles, meta descriptions, headings and recommendations");
  let out = await write(undefined, Math.min(22_000, Math.max(8_000, remaining() - 2_000)));

  // STEP 3 - critic: verify hard rules, uniqueness, hierarchy, and analyzer consistency (max 2 retries).
  const criticCtx: CritiqueContext = { checks: checks.checks, page, related: input.relatedKeywords };
  let problems = critique(out, input.targetKeyword, criticCtx);
  for (let attempt = 1; problems.length > 0 && attempt <= MAX_FIXES; attempt++) {
    if (remaining() < 10_000) {
      log("warn", "Skipping extra rewrite to finish within the server time limit.");
      break;
    }
    log("critic", `Found ${problems.length} problem(s), e.g. ${problems[0]} Asking the writer to fix it (attempt ${attempt}/${MAX_FIXES}).`);
    try {
      out = await write({ previous: out, problems }, Math.min(16_000, Math.max(5_000, remaining() - 2_000)));
    } catch (e) {
      log("warn", `Rewrite failed (${errMsg(e).slice(0, 120)}); keeping the previous draft.`);
      break;
    }
    problems = critique(out, input.targetKeyword, criticCtx);
  }
  log("critic", problems.length ? `Accepted with ${problems.length} remaining warning(s).` : "All quality, consistency and formatting rules passed.");
  log("done", `Audit complete. SEO score ${checks.score}/100.`);

  return {
    targetKeyword: input.targetKeyword,
    keywordConfidence,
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
  page: Pick<PageData, "source" | "title" | "metaDescription" | "h1" | "h2" | "text" | "wordCount" | "images" | "imagesMissingAlt">;
  target: string;
  related: string[];
  type: SuggestionType;
  label: string;
  current: string;
  siblings?: string[];
  instruction?: string;
}): Promise<{ text: string; provider: string }> {
  const deadline = Date.now() + 45_000;
  const base: ChatMessage[] = [
    { role: "system", content: REWRITE_SYSTEM },
    { role: "user", content: rewritePrompt(a) },
  ];
  let msgs = base;
  let text = a.current;
  let provider = "";
  const ctx: CritiqueContext = { page: a.page, related: a.related, siblings: a.siblings ?? [a.current] };
  for (let i = 0; i <= MAX_FIXES; i++) {
    const left = deadline - Date.now();
    if (i > 0 && left < 6_000) break;
    const r = await llmJSON(msgs, RewriteSchema, 0.8, Math.min(16_000, Math.max(4_000, left)));
    text = r.data.text;
    provider = r.provider;
    const problems = singleProblems(a.type, a.label, text, a.target, ctx);
    if (problems.length === 0) break;
    msgs = [
      ...base,
      { role: "assistant", content: JSON.stringify({ text }) },
      { role: "user", content: `Problems:\n- ${problems.join("\n- ")}\nReturn corrected JSON: {"text": "..."}` },
    ];
  }
  return { text, provider };
}
