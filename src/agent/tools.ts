import dns from "node:dns/promises";
import net from "node:net";
import { computeKeywordStats, parseHtml, runChecks } from "@/lib/seo";
import type { AgentInput, Check, KeywordStat, PageData } from "@/lib/types";

// ---------- SSRF protection: never let users make the server call internal addresses ----------

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    return l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80") || l.startsWith("::ffff:");
  }
  return true;
}

async function lookupWithTimeout(host: string, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      dns.lookup(host, { all: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("DNS lookup timed out")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function assertSafeUrl(raw: string, timeoutMs: number): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https URLs are allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Local addresses are not allowed");
  }
  const addresses = net.isIP(host) ? [{ address: host }] : await lookupWithTimeout(host, timeoutMs);
  if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
    throw new Error("That URL points to a private or internal address");
  }
  return url;
}

async function fetchHtml(raw: string, timeoutMs = 10_000): Promise<{ html: string; finalUrl: string }> {
  let current = raw;
  const deadline = Date.now() + timeoutMs;
  for (let i = 0; i <= 3; i++) {
    const left = deadline - Date.now();
    if (left <= 500) throw new Error("Timed out fetching the page");
    const url = await assertSafeUrl(current, left); // re-validated on every redirect
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; AISEOAuditBot/1.0)", Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())),
    });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`the page returned HTTP ${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    if (!/html|xml/i.test(type)) throw new Error(`the URL is not an HTML page (${type || "unknown type"})`);
    return { html: (await res.text()).slice(0, 1_500_000), finalUrl: url.toString() };
  }
  throw new Error("too many redirects");
}

// ---------- Tools the agent can call ----------

export const TOOL_NAMES = ["fetch_page", "keyword_stats", "technical_check"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** Shared state the tools read from and write to during one audit. */
export interface ToolContext {
  input: AgentInput;
  page: PageData | null;
  keywords: KeywordStat[] | null;
  checks: { checks: Check[]; score: number } | null;
}

const yn = (b: boolean) => (b ? "yes" : "no");

/**
 * Runs a tool and returns a text observation for the model.
 * The FIRST LINE is a short summary (it is shown in the live agent trace).
 * Throws if the tool cannot run.
 */
export async function runTool(name: ToolName, ctx: ToolContext): Promise<string> {
  switch (name) {
    case "fetch_page": {
      if (ctx.input.inputType !== "url" || !ctx.input.url) {
        return "Pasted content is already loaded, no fetch needed.";
      }
      const { html, finalUrl } = await fetchHtml(ctx.input.url);
      const p = parseHtml(html, finalUrl, "url");
      ctx.page = p;
      return [
        `Fetched page "${p.title || "(no title)"}" - ${p.wordCount} words, ${p.h1.length} H1, ${p.h2.length} H2`,
        `Title length: ${p.title.length}. Meta description length: ${p.metaDescription.length}.`,
        `H1: ${p.h1.join(" | ") || "(none)"}`,
        `Images: ${p.images} (${p.imagesMissingAlt} without alt). Links: ${p.internalLinks} internal, ${p.externalLinks} external.`,
      ].join("\n");
    }

    case "keyword_stats": {
      if (!ctx.page) throw new Error("page not loaded yet - call fetch_page first");
      const { targetKeyword, relatedKeywords } = ctx.input;
      const stats = computeKeywordStats(ctx.page, targetKeyword, relatedKeywords);
      ctx.keywords = stats;
      const t = stats[0];
      const lines = stats.map(
        (k) =>
          `- "${k.keyword}"${k.isTarget ? " (target)" : ""}: ${k.count} uses, ${k.density}%; title ${yn(k.inTitle)}, meta ${yn(k.inMeta)}, H1 ${yn(k.inH1)}, intro ${yn(k.inIntro)}`
      );
      return [`Target "${t.keyword}" used ${t.count}x (${t.density}%), in title: ${yn(t.inTitle)}, H1: ${yn(t.inH1)}`, ...lines].join("\n");
    }

    case "technical_check": {
      if (!ctx.page) throw new Error("page not loaded yet - call fetch_page first");
      ctx.keywords ??= computeKeywordStats(ctx.page, ctx.input.targetKeyword, ctx.input.relatedKeywords);
      const result = runChecks(ctx.page, ctx.keywords);
      ctx.checks = result;
      const applicable = result.checks.filter((c) => c.applicable);
      const failed = applicable.filter((c) => !c.pass);
      return [
        `Score ${result.score}/100 - ${applicable.length - failed.length} of ${applicable.length} checks passed`,
        ...failed.map((c) => `FAILED: ${c.label} (${c.detail})`),
      ].join("\n");
    }
  }
}
