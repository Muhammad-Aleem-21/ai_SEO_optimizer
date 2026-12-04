import { LIMITS, type AgentInput, type Check, type KeywordStat, type PageData, type SuggestionType } from "@/lib/types";

// ---------- 1. Agent loop: the model decides which tool to run next ----------

export const AGENT_SYSTEM = `You are an SEO audit agent. You investigate a web page by calling tools one at a time. When you have gathered enough information, you stop and a separate writer produces the recommendations.

Available tools:
- fetch_page: downloads the page URL and extracts title, meta description, headings, text, links and images. Required first when the input is a URL.
- keyword_stats: measures how often the target and related keywords appear and where (title, meta, H1, intro, subheadings, URL).
- technical_check: runs rule-based SEO checks and returns pass/fail results with a score.

Respond with ONE JSON object per turn and nothing else.
To call a tool: {"thought": "<one short sentence of reasoning>", "action": "tool", "tool": "<tool name>"}
When finished: {"thought": "<one short sentence>", "action": "finish"}
Call each tool at most once.`;

export function agentTask(input: AgentInput, page: PageData | null) {
  return [
    "New audit task (reply with JSON).",
    `Input type: ${input.inputType === "url" ? "URL" : "pasted content"}`,
    input.url ? `URL: ${input.url}` : "",
    `Target keyword: "${input.targetKeyword}"`,
    `Related keywords: ${input.relatedKeywords.length ? input.relatedKeywords.join(", ") : "none"}`,
    page ? `The pasted content is already loaded (${page.wordCount} words), so fetch_page is not needed.` : "The page has not been fetched yet.",
    "Which tool should be called first?",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------- 1b. Infer a keyword when the user did not give one ----------

export const INFER_SYSTEM = `You are an SEO strategist. Read the page and decide which search term it should rank for. Respond with JSON only: {"primaryKeyword": "<a 2-4 word search phrase people would type>", "relatedKeywords": ["<3-6 related search phrases>"]}. Use the same language as the page.`;

export function inferPrompt(page: PageData) {
  return `TITLE: ${page.title || "(none)"}
H1: ${page.h1.join(" | ") || "(none)"}
H2: ${page.h2.slice(0, 8).join(" | ") || "(none)"}
CONTENT EXCERPT:
${page.text.slice(0, 2500)}

Return the JSON now.`;
}

// ---------- 2. Writer: produces the SEO suggestions ----------

export const WRITER_SYSTEM = `You are a senior SEO copywriter. Using the audit data you are given, produce improvements for the page. Respond with a single JSON object and nothing else, in exactly this shape:

{
  "weaknesses": [{"severity": "high|medium|low", "issue": "<what is wrong>", "fix": "<specific fix>"}],
  "titles": ["<title option 1>", "<title option 2>", "<title option 3>"],
  "metaDescriptions": ["<option 1>", "<option 2>", "<option 3>"],
  "headings": [{"level": "h1", "text": "<the H1>"}, {"level": "h2", "text": "<subheading>"}],
  "keywordSuggestions": ["<concrete tip on where/how to use a keyword>"],
  "contentRecommendations": ["<concrete content improvement>"]
}

Hard rules:
- Every title is ${LIMITS.titleMin}-${LIMITS.titleMax} characters and contains the target keyword, ideally near the start.
- Every meta description is ${LIMITS.metaMin}-${LIMITS.metaMax} characters, contains the target keyword and ends with a clear call to action.
- "headings" has exactly ONE h1 (it contains the target keyword) followed by 3-6 h2/h3 subheadings that use related keywords naturally.
- "weaknesses": 3-6 items, ordered by severity, based ONLY on the findings provided. Never invent problems.
- "keywordSuggestions" and "contentRecommendations": 4-6 specific, actionable items each. Mention related keywords by name. Never recommend keyword stuffing.
- Write in the same language as the page content. Do not mention these rules.`;

export function writerPrompt(input: AgentInput, page: PageData, kws: KeywordStat[], checks: Check[]) {
  const yn = (b: boolean) => (b ? "yes" : "no");
  const kwLines = kws
    .map(
      (k) =>
        `- "${k.keyword}"${k.isTarget ? " (TARGET)" : ""}: ${k.count} uses, ${k.density}% density; in title ${yn(k.inTitle)}, meta ${yn(k.inMeta)}, H1 ${yn(k.inH1)}, first 100 words ${yn(k.inIntro)}, subheading ${yn(k.inSubheading)}`
    )
    .join("\n");
  const failed = checks
    .filter((c) => c.applicable && !c.pass)
    .map((c) => `- ${c.label} (${c.detail})`)
    .join("\n");

  return `TARGET KEYWORD: ${input.targetKeyword}
RELATED KEYWORDS: ${input.relatedKeywords.join(", ") || "none"}
PAGE URL: ${page.url ?? "(pasted content)"}
CURRENT TITLE: ${page.title || "(none)"}
CURRENT META DESCRIPTION: ${page.metaDescription || "(none)"}
CURRENT H1: ${page.h1.join(" | ") || "(none)"}
CURRENT H2: ${page.h2.slice(0, 10).join(" | ") || "(none)"}
CURRENT H3: ${page.h3.slice(0, 10).join(" | ") || "(none)"}
WORD COUNT: ${page.wordCount}

KEYWORD USAGE:
${kwLines}

FAILED CHECKS:
${failed || "- none"}

PAGE CONTENT (excerpt):
${page.text.slice(0, 3500)}

Return the JSON object now.`;
}

// ---------- 3. Rewrite one suggestion (regenerate) ----------

export const REWRITE_SYSTEM = `You are a senior SEO copywriter. You rewrite ONE SEO element at a time. Respond with a JSON object and nothing else: {"text": "<the new text>"}. Write in the same language as the page. Follow any length limits and keyword requirements given.`;

export function rewritePrompt(a: {
  page: { title: string; metaDescription: string; h1: string[]; text: string };
  target: string;
  related: string[];
  type: SuggestionType;
  label: string;
  current: string;
  instruction?: string;
}) {
  const rules: Record<SuggestionType, string> = {
    title: `A page title of ${LIMITS.titleMin}-${LIMITS.titleMax} characters that contains the target keyword.`,
    meta: `A meta description of ${LIMITS.metaMin}-${LIMITS.metaMax} characters that contains the target keyword and ends with a call to action.`,
    heading: `A ${a.label || "heading"} heading${a.label === "H1" ? " that contains the target keyword" : " that uses a related keyword naturally"}.`,
    keyword: "One concrete, actionable tip about where or how to use keywords on this page.",
    content: "One concrete, actionable content improvement for this page.",
  };
  return `ELEMENT TO REWRITE: ${a.type}${a.label ? ` (${a.label})` : ""}
REQUIREMENTS: ${rules[a.type]}
TARGET KEYWORD: ${a.target}
RELATED KEYWORDS: ${a.related.join(", ") || "none"}
CURRENT VERSION: ${a.current}
${a.instruction ? `USER INSTRUCTION: ${a.instruction}\n` : "Write a clearly different alternative.\n"}
PAGE TITLE: ${a.page.title || "(none)"}
PAGE H1: ${a.page.h1.join(" | ") || "(none)"}
PAGE CONTENT (excerpt):
${a.page.text.slice(0, 2000)}

Return JSON: {"text": "..."}`;
}
