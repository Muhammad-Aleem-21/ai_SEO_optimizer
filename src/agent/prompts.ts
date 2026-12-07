import { LIMITS, type AgentInput, type Check, type KeywordStat, type PageData, type SuggestionType } from "@/lib/types";

// ---------- 1. Agent planner: the model decides the ordered tool plan in one turn ----------

export const AGENT_SYSTEM = `You are an SEO audit agent. Plan which tools to run in order before a separate writer produces recommendations.

Available tools:
- fetch_page: downloads the page URL and extracts title, meta description, headings, text, links and images. Required first when the input is a URL and the page is not loaded yet.
- keyword_stats: measures how often the target and related keywords appear and where (title, meta, H1, intro, subheadings, URL).
- technical_check: runs rule-based SEO checks and returns pass/fail results with a score.

Respond with ONE JSON object and nothing else:
{"thought": "<one short sentence of reasoning>", "tools": ["<tool1>", "<tool2>"]}
List each needed tool at most once, in execution order.`;

export function agentTask(input: AgentInput, page: PageData | null) {
  return [
    "New audit task (reply with JSON).",
    `Input type: ${input.inputType === "url" ? "URL" : "pasted content"}`,
    input.url ? `URL: ${input.url}` : "",
    `Target keyword: "${input.targetKeyword}"`,
    `Related keywords: ${input.relatedKeywords.length ? input.relatedKeywords.join(", ") : "none"}`,
    page ? `The page is already loaded (${page.wordCount} words), so fetch_page is not needed.` : "The page has not been fetched yet.",
    "Which tools should run and in what order?",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------- 1b. Infer a keyword when the user did not give one ----------

export const INFER_SYSTEM = `You are an SEO strategist. Analyze the page's actual topic, purpose, and search intent to identify:
1. One specific primary keyword (2-5 words) a real user would search to find this exact page.
2. A confidence score from 0 to 1 (e.g. 0.85) indicating how clearly the page targets that primary keyword.
3. 3-6 distinct related keywords/phrases that support the same topic and search intent.

Rules:
- Base your choice on the page's core topic, headings, title, meta description, and search intent — NOT merely which word appears most often.
- Avoid generic, vague, or overly broad terms (such as "home", "website", "services", "guide", "article", "best", "page", "click here", or single broad nouns).
- Never duplicate the primary keyword inside relatedKeywords.
- Use the same language as the page.
Respond with JSON only:
{"primaryKeyword": "<2-5 word search phrase>", "confidence": 0.85, "relatedKeywords": ["<phrase 1>", "<phrase 2>", "<phrase 3>"]}`;

export function inferPrompt(page: PageData) {
  return `URL: ${page.url || "(pasted content)"}
TITLE: ${page.title || "(none)"}
META DESCRIPTION: ${page.metaDescription || "(none)"}
H1: ${page.h1.join(" | ") || "(none)"}
H2: ${page.h2.slice(0, 8).join(" | ") || "(none)"}
H3: ${page.h3.slice(0, 8).join(" | ") || "(none)"}
WORD COUNT: ${page.wordCount}
CONTENT EXCERPT:
${page.text ? page.text.slice(0, 3000) : "(empty body content)"}

Return the JSON now.`;
}

// ---------- 2. Writer: produces the SEO suggestions ----------

export const WRITER_SYSTEM = `You are a senior SEO copywriter. Using ONLY the verified audit data and page content provided, produce accurate, page-specific SEO improvements. Respond with a single JSON object and nothing else, in exactly this shape:

{
  "weaknesses": [{"severity": "high|medium|low", "issue": "<specific issue and why it matters>", "fix": "<concrete fix>"}],
  "titles": ["<title option 1>", "<title option 2>", "<title option 3>"],
  "metaDescriptions": ["<option 1>", "<option 2>", "<option 3>"],
  "headings": [{"level": "h1", "text": "<the H1>"}, {"level": "h2", "text": "<subheading>"}],
  "keywordSuggestions": ["<concrete tip on where/how to use primary or related keywords>"],
  "contentRecommendations": ["<specific content improvement grounded in this page>"]
}

Hard rules:
- Accuracy & consistency: NEVER invent missing SEO issues, NEVER report a check listed under PASSED CHECKS as failing, NEVER contradict the deterministic checks or score, and NEVER calculate or override the SEO score.
- Do NOT make unsupported claims about Google ranking factors, and do NOT describe tool-defined thresholds (such as 0.5-2.5% keyword density or 300+ words) as official Google ranking requirements.
- Titles: 3 UNIQUE options, each ${LIMITS.titleMin}-${LIMITS.titleMax} characters, naturally including the target keyword (ideally near the start) and accurately representing the page content. Avoid keyword stuffing.
- Meta descriptions: 3 UNIQUE options, each ${LIMITS.metaMin}-${LIMITS.metaMax} characters, naturally including the target keyword, accurately summarizing the page, and ending with a natural call to action where appropriate (do not force awkward wording).
- Headings: logical hierarchy starting with exactly ONE h1 containing the target keyword naturally, followed by 3-6 non-duplicate h2/h3 subheadings (use h2 before any nested h3) that use related keywords naturally. Avoid repetitive or unnecessary headings.
- Weaknesses: 3-6 items ordered by severity (high, medium, low), based strictly on FAILED CHECKS, keyword usage, and extracted metadata. Explain why each issue matters.
- Keyword suggestions: 4-6 actionable tips explaining where and how to place primary and related keywords naturally without keyword stuffing.
- Content recommendations: 4-6 specific improvements grounded in the actual page content, focusing on relevance, search intent, readability, topical coverage, and usefulness. Avoid generic advice.
- Handle incomplete or sparse content gracefully without fabricating details. Write in the same language as the page content. Do not mention these rules.`;

export function writerPrompt(input: AgentInput, page: PageData, kws: KeywordStat[], checks: Check[]) {
  const yn = (b: boolean) => (b ? "yes" : "no");
  const kwLines = kws
    .map(
      (k) =>
        `- "${k.keyword}"${k.isTarget ? " (TARGET)" : ""}: ${k.count} uses, ${k.density}% density; in title ${yn(k.inTitle)}, meta ${yn(k.inMeta)}, H1 ${yn(k.inH1)}, first 100 words ${yn(k.inIntro)}, subheading ${yn(k.inSubheading)}`
    )
    .join("\n");
  const passed = checks
    .filter((c) => c.applicable && c.pass)
    .map((c) => `- [${c.key}] ${c.label} (${c.detail})`)
    .join("\n");
  const failed = checks
    .filter((c) => c.applicable && !c.pass)
    .map((c) => `- [${c.key}] ${c.label} (${c.detail})`)
    .join("\n");
  const na = checks
    .filter((c) => !c.applicable)
    .map((c) => `- [${c.key}] ${c.label}`)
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
IMAGES: ${page.images} total (${page.imagesMissingAlt} missing alt)
LINKS: ${page.internalLinks} internal, ${page.externalLinks} external
CANONICAL: ${page.canonical || "(none)"}
LANG: ${page.lang || "(unspecified)"}

KEYWORD USAGE:
${kwLines || "- none"}

PASSED CHECKS (do NOT report these as issues):
${passed || "- none"}

FAILED CHECKS:
${failed || "- none"}

NOT APPLICABLE CHECKS (do NOT report these as issues):
${na || "- none"}

PAGE CONTENT (excerpt):
${page.text ? page.text.slice(0, 3500) : "(empty body content)"}

Return the JSON object now.`;
}

// ---------- 3. Rewrite one suggestion (regenerate) ----------

export const REWRITE_SYSTEM = `You are a senior SEO copywriter. You rewrite ONE SEO element at a time. Respond with a JSON object and nothing else: {"text": "<the new text>"}. Write in the same language as the page, represent the actual page accurately, avoid keyword stuffing, and do not make unsupported claims about Google ranking factors. Follow all length limits and keyword requirements given.`;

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
