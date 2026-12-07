import * as cheerio from "cheerio";
import { type Check, type KeywordStat, type PageData } from "./types";

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const countWords = (s: string) => (s ? s.split(/\s+/).length : 0);

/** Extract SEO-relevant data from an HTML document. */
export function parseHtml(html: string, pageUrl?: string, source: "url" | "html" = "url"): PageData {
  const $ = cheerio.load(html);

  const title = clean($("head > title").first().text() || $("title").first().text());
  const metaDescription = clean(
    $("meta[name]")
      .filter((_, el) => ($(el).attr("name") ?? "").trim().toLowerCase() === "description")
      .first()
      .attr("content") ?? ""
  );
  const canonical = $('link[rel="canonical"]').attr("href") ?? "";
  const hasViewport = $('meta[name="viewport"]').length > 0;
  const lang = $("html").attr("lang") ?? "";

  const headings = (tag: string) =>
    $(tag)
      .map((_, el) => clean($(el).text()))
      .get()
      .filter(Boolean);
  const h1 = headings("h1");
  const h2 = headings("h2");
  const h3 = headings("h3");

  const images = $("img").length;
  // Decorative images may use alt=""; missing alt or whitespace-only alt fails.
  const imagesMissingAlt = $("img").filter((_, el) => {
    const alt = $(el).attr("alt");
    if (alt === undefined) return true;
    return alt.length > 0 && alt.trim().length === 0;
  }).length;

  let host = "";
  try {
    host = pageUrl ? new URL(pageUrl).hostname : "";
  } catch {}
  let internalLinks = 0;
  let externalLinks = 0;
  $("a[href]").each((_, el) => {
    const href = ($(el).attr("href") ?? "").trim();
    if (!href || href.startsWith("#")) return;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:/i.test(href)) return;
    if (pageUrl) {
      try {
        const resolved = new URL(href, pageUrl);
        if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return;
        if (resolved.hostname === host) internalLinks++;
        else externalLinks++;
      } catch {}
      return;
    }
    if (/^https?:\/\//i.test(href) || href.startsWith("//")) {
      try {
        const resolved = new URL(href.startsWith("//") ? `https:${href}` : href);
        if (host && resolved.hostname === host) internalLinks++;
        else externalLinks++;
      } catch {}
    } else {
      internalLinks++;
    }
  });

  $("script,style,noscript,svg,iframe,nav,footer,aside,form").remove();
  const text = clean($("body").text() || $.root().text());

  return {
    source,
    url: pageUrl,
    title,
    metaDescription,
    h1,
    h2,
    h3,
    text,
    wordCount: countWords(text),
    images,
    imagesMissingAlt,
    internalLinks,
    externalLinks,
    canonical,
    hasViewport,
    lang,
  };
}

/** Pasted content can be HTML, markdown-ish text, or plain text. */
export function parsePastedContent(raw: string): PageData {
  if (/<!doctype\s|<\/?(html|head|body|main|h1|h2|h3|p|div|title|meta|article|section)[\s>]/i.test(raw)) {
    return parseHtml(raw, undefined, "html");
  }
  const h1: string[] = [];
  const h2: string[] = [];
  const h3: string[] = [];
  const body: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^(#{1,3})\s+(.*)$/);
    if (m) {
      const text = clean(m[2]);
      if (text) {
        (m[1].length === 1 ? h1 : m[1].length === 2 ? h2 : h3).push(text);
        body.push(text);
      }
    } else {
      body.push(line);
    }
  }
  const text = clean(body.join(" "));
  return {
    source: "text",
    title: "",
    metaDescription: "",
    h1,
    h2,
    h3,
    text,
    wordCount: countWords(text),
    images: 0,
    imagesMissingAlt: 0,
    internalLinks: 0,
    externalLinks: 0,
    canonical: "",
    hasViewport: false,
    lang: "",
  };
}

// ---------- keyword statistics ----------

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phrase = (k: string) => {
  const parts = k.trim().split(/\s+/).filter(Boolean).map(escapeRegex);
  return new RegExp(`(?<![\\p{L}\\p{N}])${parts.join("\\s+")}(?![\\p{L}\\p{N}])`, "giu");
};
export const countPhrase = (text: string, k: string) => (k.trim() ? (text.match(phrase(k)) ?? []).length : 0);
const has = (text: string, k: string) => countPhrase(text, k) > 0;

function hasKeywordInUrl(slug: string, keyword: string): boolean {
  if (!slug) return false;
  const parts = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean).map(escapeRegex);
  if (parts.length === 0) return false;
  const hyphen = parts.join("-");
  const underscore = parts.join("_");
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${hyphen}|${underscore})(?![\\p{L}\\p{N}])`, "u").test(slug);
}

export function computeKeywordStats(page: PageData, target: string, related: string[]): KeywordStat[] {
  const intro = page.text ? page.text.split(/\s+/).slice(0, 100).join(" ") : "";
  let slug = "";
  try {
    slug = page.url ? decodeURIComponent(new URL(page.url).pathname).toLowerCase() : "";
  } catch {}
  const h1Text = page.h1.join(" \n ");
  const subText = [...page.h2, ...page.h3].join(" \n ");

  return [target, ...related]
    .map((k) => k.trim())
    .filter(Boolean)
    .map((keyword, i) => {
      const count = countPhrase(page.text, keyword);
      const words = keyword.split(/\s+/).filter(Boolean).length;
      const density = page.wordCount ? +(((count * words) / page.wordCount) * 100).toFixed(2) : 0;
      return {
        keyword,
        isTarget: i === 0,
        count,
        density,
        inTitle: has(page.title, keyword),
        inMeta: has(page.metaDescription, keyword),
        inH1: has(h1Text, keyword),
        inIntro: has(intro, keyword),
        inUrl: hasKeywordInUrl(slug, keyword),
        inSubheading: has(subText, keyword),
      };
    });
}

// ---------- rule-based checks and score ----------

export function runChecks(page: PageData, kws: KeywordStat[]): { checks: Check[]; score: number } {
  const target = kws[0];
  const related = kws.slice(1);
  const markup = page.source !== "text";
  const isUrl = page.source === "url" && !!page.url;
  const checks: Check[] = [];
  const add = (key: string, label: string, points: number, pass: boolean, detail: string, applicable = true) =>
    checks.push({ key, label, points, pass, applicable, detail });

  const tl = page.title.length;
  const ml = page.metaDescription.length;
  const relatedUsed = related.filter((k) => k.count > 0).length;

  add("title_present", "Non-empty <title> tag exists", 8, tl > 0, tl ? `${tl} characters` : "Missing title", markup);
  add("title_keyword", "Target keyword in <title>", 7, !!target?.inTitle,
    target?.inTitle ? "Found" : "Not found", markup);
  add("meta_present", "Non-empty meta description exists", 7, ml > 0,
    ml ? `${ml} characters` : "Missing meta description", markup);
  add("meta_keyword", "Target keyword in meta description", 4, !!target?.inMeta,
    target?.inMeta ? "Found" : "Not found", markup);
  add("h1_present", "At least one non-empty H1 exists", 7, page.h1.length >= 1, `${page.h1.length} found`);
  add("h1_keyword", "Target keyword in at least one H1", 7, !!target?.inH1,
    target?.inH1 ? "Found" : "Not found");
  add("keyword_intro", "Target keyword in the first 100 words", 5, !!target?.inIntro,
    target?.inIntro ? "Found" : "Not found");
  add("keyword_density", "Target keyword density between 0.5% and 2.5% (guideline)", 7,
    !!target && target.density >= 0.5 && target.density <= 2.5, `${target?.density ?? 0}% (${target?.count ?? 0} uses)`);
  add("subheadings", "At least 2 descriptive H2 subheadings", 5, page.h2.length >= 2, `${page.h2.length} found`);
  add("subheading_keyword", "Target or related keyword in an H2 or H3", 5,
    kws.some((k) => k.inSubheading), kws.some((k) => k.inSubheading) ? "Found" : "Not found");
  add("word_count", "At least 300 words of body text (content guideline)", 7,
    page.wordCount >= 300, `${page.wordCount} words`);
  add("related_keywords", "At least 50% of related keywords used", 8,
    related.length > 0 && relatedUsed / related.length >= 0.5, `${relatedUsed}/${related.length} used`, related.length > 0);
  add("image_alt", "Informative images have descriptive alt text", 7, page.imagesMissingAlt === 0,
    page.imagesMissingAlt ? `${page.imagesMissingAlt} of ${page.images} missing alt` : `All ${page.images} valid`,
    markup && page.images > 0);
  add("internal_links", "At least 2 crawlable internal links", 8, page.internalLinks >= 2,
    `${page.internalLinks} found`, isUrl);
  add("url_keyword", "Target keyword in the URL path", 8, !!target?.inUrl,
    target?.inUrl ? "Found" : "Not found", isUrl);

  const applicable = checks.filter((c) => c.applicable);
  const total = applicable.reduce((n, c) => n + c.points, 0);
  const earned = applicable.filter((c) => c.pass).reduce((n, c) => n + c.points, 0);
  const score = total ? Math.min(100, Math.round((earned / total) * 100)) : 0;
  return { checks, score };
}
