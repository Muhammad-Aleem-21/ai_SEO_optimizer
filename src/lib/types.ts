// Shared types and constants used by both the server (agent, API) and the client (UI).

export const LIMITS = { titleMin: 30, titleMax: 60, metaMin: 120, metaMax: 160 } as const;

export type SuggestionType = "title" | "meta" | "heading" | "keyword" | "content";

export interface PageData {
  source: "url" | "html" | "text";
  url?: string;
  title: string;
  metaDescription: string;
  h1: string[];
  h2: string[];
  h3: string[];
  text: string;
  wordCount: number;
  images: number;
  imagesMissingAlt: number;
  internalLinks: number;
  externalLinks: number;
  canonical: string;
  hasViewport: boolean;
  lang: string;
}

export interface KeywordStat {
  keyword: string;
  isTarget: boolean;
  count: number;
  density: number; // percent of total words
  inTitle: boolean;
  inMeta: boolean;
  inH1: boolean;
  inIntro: boolean; // first 100 words
  inUrl: boolean;
  inSubheading: boolean;
}

export interface Check {
  key: string;
  label: string;
  points: number;
  pass: boolean;
  applicable: boolean;
  detail: string;
}

export interface Weakness {
  severity: "high" | "medium" | "low";
  issue: string;
  fix: string;
}

export interface TraceStep {
  step: string; // start | think | tool | auto | write | critic | warn | done
  detail: string;
  at: string;
}

export interface Suggestion {
  id: string;
  type: SuggestionType;
  label: string;
  original: string; // what the AI first produced
  text: string; // current (possibly edited / regenerated) text
  saved: boolean;
}

export interface AgentInput {
  inputType: "url" | "text";
  url?: string;
  content?: string;
  targetKeyword: string;
  relatedKeywords: string[];
}

export interface AuditSummary {
  id: string;
  projectId: string;
  projectName: string;
  targetKeyword: string;
  url?: string;
  inputType: "url" | "text";
  score: number;
  suggestionCount: number;
  savedCount: number;
  createdAt: string;
}

export interface SavedSuggestion {
  id: string;
  auditId: string;
  type: SuggestionType;
  label: string;
  text: string;
  projectName: string;
  targetKeyword: string;
}

export interface AuditDetail {
  id: string;
  projectId: string;
  projectName: string;
  inputType: "url" | "text";
  url?: string;
  targetKeyword: string;
  keywordConfidence?: number;
  relatedKeywords: string[];
  page: PageData;
  keywords: KeywordStat[];
  checks: Check[];
  score: number;
  weaknesses: Weakness[];
  suggestions: Suggestion[];
  trace: TraceStep[];
  providers: string[];
  createdAt: string;
}
