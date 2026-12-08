"use client";

import Link from "next/link";
import { useState } from "react";
import SuggestionCard from "@/components/SuggestionCard";
import { api, btnGhost, btnPrimary, cardCls, fmtDate, inputCls, scoreColor } from "@/lib/client";
import type { AuditDetail, Suggestion } from "@/lib/types";

const severityStyle = {
  high: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
  medium: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  low: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
} as const;

const groups: { type: Suggestion["type"]; title: string }[] = [
  { type: "title", title: "Title options" },
  { type: "meta", title: "Meta description options" },
  { type: "heading", title: "Heading structure" },
  { type: "keyword", title: "Keyword usage suggestions" },
  { type: "content", title: "Content improvements" },
];

const checkRecommendations: Record<string, string> = {
  title_present: "Add a non-empty <title> tag describing the page topic.",
  title_keyword: "Include the target keyword naturally inside the <title> tag.",
  meta_present: "Add a non-empty meta description summarizing the page.",
  meta_keyword: "Include the target keyword naturally in the meta description.",
  h1_present: "Add at least one non-empty H1 heading for the main topic.",
  h1_keyword: "Include the target keyword naturally in an H1 heading.",
  keyword_intro: "Mention the target keyword naturally within the first 100 words of body copy.",
  keyword_density: "Aim for roughly 0.5%–2.5% keyword density as a tool guideline (not a Google rule).",
  subheadings: "Break content into at least 2 descriptive H2 subheadings.",
  subheading_keyword: "Use the target or a related keyword naturally in an H2 or H3 subheading.",
  word_count: "Expand body content to at least 300 words where helpful (content guideline, not a Google rule).",
  related_keywords: "Incorporate at least half of the related keywords naturally in the body text.",
  image_alt: "Add descriptive alt text to informative images (decorative images may use alt=\"\").",
  internal_links: "Add at least 2 crawlable internal links pointing to valid pages on this site.",
  url_keyword: "Use the target keyword in the URL path with words separated by hyphens or underscores.",
};

const Mark = ({ on }: { on: boolean }) => (
  <span className={on ? "text-emerald-600 dark:text-emerald-400" : "text-slate-300 dark:text-slate-600"}>{on ? "✓" : "–"}</span>
);

export default function AuditReport({
  audit,
  guest = false,
  onAuditChange,
  onDelete,
  onNewAudit,
}: {
  audit: AuditDetail;
  guest?: boolean;
  onAuditChange?: (next: AuditDetail) => void;
  onDelete?: () => void;
  onNewAudit?: () => void;
}) {
  const [editingKw, setEditingKw] = useState(false);
  const [kwTarget, setKwTarget] = useState(audit.targetKeyword);
  const [kwRelated, setKwRelated] = useState(audit.relatedKeywords.join(", "));
  const [savingKw, setSavingKw] = useState(false);
  const [kwError, setKwError] = useState("");

  function updateSuggestion(s: Suggestion) {
    onAuditChange?.({ ...audit, suggestions: audit.suggestions.map((x) => (x.id === s.id ? s : x)) });
  }

  async function saveKeywords(e: React.FormEvent) {
    e.preventDefault();
    const target = kwTarget.trim();
    if (!target || guest) return;
    setSavingKw(true);
    setKwError("");
    try {
      const data = await api<{ audit: AuditDetail }>(`/api/audits/${audit.id}`, {
        method: "PATCH",
        json: {
          targetKeyword: target,
          relatedKeywords: kwRelated.split(",").map((k) => k.trim()).filter(Boolean),
        },
      });
      onAuditChange?.(data.audit);
      setKwTarget(data.audit.targetKeyword);
      setKwRelated(data.audit.relatedKeywords.join(", "));
      setEditingKw(false);
    } catch (err) {
      setKwError(err instanceof Error ? err.message : "Could not update keywords");
    } finally {
      setSavingKw(false);
    }
  }

  const rerun = new URLSearchParams({
    project: audit.projectName,
    mode: audit.inputType,
    ...(audit.url ? { url: audit.url } : {}),
  });
  const applicable = audit.checks.filter((c) => c.applicable);
  const passedChecks = applicable.filter((c) => c.pass);
  const failedChecks = applicable.filter((c) => !c.pass);
  const earnedPoints = passedChecks.reduce((n, c) => n + c.points, 0);
  const maxPoints = applicable.reduce((n, c) => n + c.points, 0);
  const topFixes = [...failedChecks]
    .sort((a, b) => b.points - a.points)
    .slice(0, 4)
    .map((c) => ({
      text: checkRecommendations[c.key] ?? `Fix: ${c.label}`,
      badge: `+${c.points} pts`,
    }));
  const extraTips = audit.suggestions
    .filter((s) => s.type === "content" || s.type === "keyword")
    .slice(0, Math.max(0, 4 - topFixes.length))
    .map((s) => ({ text: s.text, badge: s.label }));
  const briefRecommendations = [...topFixes, ...extraTips];

  return (
    <div className="space-y-6">
      {guest && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <p>
            <strong>Guest mode:</strong> Nothing was saved. Create a free account or log in to save up to 2 free audit results.
          </p>
          <div className="flex items-center gap-2">
            <Link href="/register" className={btnPrimary}>Create account</Link>
            <Link href="/login" className={btnGhost}>Log in</Link>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {!guest && <Link href="/dashboard" className="text-sm text-slate-500 hover:underline">← Dashboard</Link>}
          <h1 className="mt-1 text-2xl font-semibold">{audit.projectName}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-500">
            <span>
              Keyword: <span className="font-medium text-slate-700 dark:text-slate-300">{audit.targetKeyword}</span>
            </span>
            {audit.keywordConfidence !== undefined && (
              <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                {Math.round(audit.keywordConfidence * 100)}% confidence
              </span>
            )}
            {!guest && (
              <button
                type="button"
                onClick={() => {
                  setKwTarget(audit.targetKeyword);
                  setKwRelated(audit.relatedKeywords.join(", "));
                  setKwError("");
                  setEditingKw((v) => !v);
                }}
                className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                {editingKw ? "Cancel" : "Edit keywords"}
              </button>
            )}
            {audit.url && <>· <a href={audit.url} target="_blank" rel="noreferrer" className="hover:underline">{audit.url}</a></>}
            <span>· {fmtDate(audit.createdAt)}</span>
          </div>
          {editingKw && !guest && (
            <form onSubmit={saveKeywords} className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-600 dark:text-slate-300">Primary keyword</span>
                <input className={inputCls} value={kwTarget} onChange={(e) => setKwTarget(e.target.value)} required disabled={savingKw} />
              </label>
              <label className="min-w-60 flex-1 text-xs">
                <span className="mb-1 block font-medium text-slate-600 dark:text-slate-300">Related keywords (comma separated)</span>
                <input className={inputCls} value={kwRelated} onChange={(e) => setKwRelated(e.target.value)} disabled={savingKw} />
              </label>
              <button type="submit" disabled={savingKw} className={btnPrimary}>
                {savingKw ? "Updating..." : "Save"}
              </button>
              {kwError && <p className="w-full text-xs text-red-600 dark:text-red-400">{kwError}</p>}
            </form>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <div className={`text-4xl font-bold ${scoreColor(audit.score)}`}>{audit.score}<span className="text-lg text-slate-400">/100</span></div>
            <div className="text-xs text-slate-500">
              {passedChecks.length} passed · {failedChecks.length} failed ({earnedPoints}/{maxPoints} pts)
            </div>
          </div>
          {guest ? (
            onNewAudit && <button type="button" onClick={onNewAudit} className={btnPrimary}>Run another audit</button>
          ) : (
            <>
              <Link href={`/audit/new?${rerun.toString()}`} className={btnGhost}>Re-run</Link>
              {onDelete && <button onClick={onDelete} className={btnGhost}>Delete</button>}
            </>
          )}
        </div>
      </div>

      {audit.weaknesses.length > 0 && (
        <section className={cardCls}>
          <h2 className="mb-1 font-semibold">SEO issues</h2>
          <p className="mb-3 text-xs text-slate-500">Problems identified from the audit findings.</p>
          <ul className="space-y-3">
            {audit.weaknesses.map((w, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className={`h-fit shrink-0 rounded-md px-2 py-0.5 text-xs font-medium ${severityStyle[w.severity] ?? severityStyle.medium}`}>{w.severity}</span>
                <div>
                  <p className="font-medium">{w.issue}</p>
                  <p className="text-slate-600 dark:text-slate-400">{w.fix}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={cardCls}>
        <h2 className="mb-1 font-semibold">Optimization recommendations</h2>
        <p className="mb-4 text-sm text-slate-500">
          {guest
            ? "AI-generated improvements ready to copy."
            : "AI-generated improvements you can edit, regenerate, copy or save. Regenerate accepts an instruction such as \"make it shorter\"."}
        </p>
        <div className="space-y-6">
          {groups.map((g) => {
            const items = audit.suggestions.filter((s) => s.type === g.type);
            if (items.length === 0) return null;
            return (
              <div key={g.type}>
                <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{g.title}</h3>
                {g.type === "title" && <p className="mb-2 text-xs text-slate-500">Current: {audit.page.title || "(none)"}</p>}
                {g.type === "meta" && <p className="mb-2 text-xs text-slate-500">Current: {audit.page.metaDescription || "(none)"}</p>}
                {g.type === "heading" && <p className="mb-2 text-xs text-slate-500">Current H1: {audit.page.h1.join(" | ") || "(none)"}</p>}
                <div className="space-y-3">
                  {items.map((s) => (
                    <SuggestionCard key={s.id} auditId={audit.id} suggestion={s} onChange={updateSuggestion} readOnly={guest} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className={cardCls}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Rule-based checks</h2>
            <span className="text-xs text-slate-500">
              {passedChecks.length} passed · {failedChecks.length} failed · {earnedPoints}/{maxPoints} pts
            </span>
          </div>
          <ul className="space-y-2.5 text-sm">
            {audit.checks.map((c) => {
              const earned = c.applicable && c.pass ? c.points : 0;
              const rec = c.applicable && !c.pass ? checkRecommendations[c.key] : undefined;
              return (
                <li key={c.key} className={c.applicable ? "" : "opacity-40"}>
                  <div className="flex items-start justify-between gap-3">
                    <span>
                      <span className={c.pass ? "text-emerald-600" : "text-red-600"}>{!c.applicable ? "·" : c.pass ? "✓" : "✗"}</span> {c.label}
                    </span>
                    <span className="shrink-0 text-xs text-slate-500">
                      {c.applicable ? `${c.detail} · ${earned}/${c.points} pts` : `n/a (0/${c.points})`}
                    </span>
                  </div>
                  {rec && <p className="ml-4 mt-0.5 text-xs text-slate-500">Recommendation: {rec}</p>}
                </li>
              );
            })}
          </ul>
        </section>

        <section className={cardCls}>
          <h2 className="mb-3 font-semibold">Keyword usage</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="pb-2 pr-3">Keyword</th><th className="pb-2 pr-3">Uses</th><th className="pb-2 pr-3">Density</th>
                  <th className="pb-2 pr-2">Title</th><th className="pb-2 pr-2">Meta</th><th className="pb-2 pr-2">H1</th><th className="pb-2 pr-2">Intro</th><th className="pb-2">Sub</th>
                </tr>
              </thead>
              <tbody>
                {audit.keywords.map((k) => (
                  <tr key={k.keyword} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-2 pr-3 font-medium">{k.keyword}{k.isTarget && <span className="ml-1 text-xs text-indigo-600">target</span>}</td>
                    <td className="py-2 pr-3">{k.count}</td>
                    <td className="py-2 pr-3">{k.density}%</td>
                    <td className="py-2 pr-2"><Mark on={k.inTitle} /></td>
                    <td className="py-2 pr-2"><Mark on={k.inMeta} /></td>
                    <td className="py-2 pr-2"><Mark on={k.inH1} /></td>
                    <td className="py-2 pr-2"><Mark on={k.inIntro} /></td>
                    <td className="py-2"><Mark on={k.inSubheading} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-500">{audit.page.wordCount} words analysed. Tool guideline for target keyword density is 0.5-2.5% (not an official Google requirement).</p>
        </section>
      </div>

      {briefRecommendations.length > 0 && (
        <section className={cardCls}>
          <h2 className="mb-1 font-semibold">Quick recommendations to improve SEO</h2>
          <p className="mb-3 text-xs text-slate-500">
            {failedChecks.length > 0
              ? "Prioritized actions based on the highest-point checks you can fix next."
              : "All applicable rule checks passed — top optimization takeaways for this page."}
          </p>
          <ul className="space-y-2 text-sm">
            {briefRecommendations.map((item, i) => (
              <li key={i} className="flex items-start justify-between gap-3">
                <span className="flex items-start gap-2 text-slate-700 dark:text-slate-300">
                  <span className="font-semibold text-indigo-600 dark:text-indigo-400">{i + 1}.</span>
                  <span>{item.text}</span>
                </span>
                <span className="shrink-0 rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  {item.badge}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
