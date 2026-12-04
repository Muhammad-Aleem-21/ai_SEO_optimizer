"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import AgentTrace from "@/components/AgentTrace";
import Navbar from "@/components/Navbar";
import SuggestionCard from "@/components/SuggestionCard";
import { api, btnGhost, cardCls, fmtDate, scoreColor } from "@/lib/client";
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

const Mark = ({ on }: { on: boolean }) => (
  <span className={on ? "text-emerald-600 dark:text-emerald-400" : "text-slate-300 dark:text-slate-600"}>{on ? "✓" : "–"}</span>
);

export default function AuditPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [audit, setAudit] = useState<AuditDetail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ audit: AuditDetail }>(`/api/audits/${id}`)
      .then((d) => setAudit(d.audit))
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load audit"));
  }, [id]);

  function updateSuggestion(s: Suggestion) {
    setAudit((a) => (a ? { ...a, suggestions: a.suggestions.map((x) => (x.id === s.id ? s : x)) } : a));
  }

  async function remove() {
    if (!confirm("Delete this audit?")) return;
    await api(`/api/audits/${id}`, { method: "DELETE" });
    router.replace("/dashboard");
  }

  if (error) {
    return (
      <>
        <Navbar />
        <main className="mx-auto w-full max-w-6xl px-6 py-10">
          <p className="text-red-600">{error}</p>
          <Link href="/dashboard" className="mt-4 inline-block text-indigo-600 hover:underline">Back to dashboard</Link>
        </main>
      </>
    );
  }
  if (!audit) {
    return (
      <>
        <Navbar />
        <main className="mx-auto w-full max-w-6xl px-6 py-10 text-slate-500">Loading audit...</main>
      </>
    );
  }

  const rerun = new URLSearchParams({
    project: audit.projectName,
    keyword: audit.targetKeyword,
    related: audit.relatedKeywords.join(", "),
    mode: audit.inputType,
    ...(audit.url ? { url: audit.url } : {}),
  });
  const applicable = audit.checks.filter((c) => c.applicable);
  const passed = applicable.filter((c) => c.pass).length;

  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-6 py-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link href="/dashboard" className="text-sm text-slate-500 hover:underline">← Dashboard</Link>
            <h1 className="mt-1 text-2xl font-semibold">{audit.projectName}</h1>
            <p className="mt-1 text-sm text-slate-500">
              Keyword: <span className="font-medium text-slate-700 dark:text-slate-300">{audit.targetKeyword}</span>
              {audit.url && <> · <a href={audit.url} target="_blank" rel="noreferrer" className="hover:underline">{audit.url}</a></>}
              {" "}· {fmtDate(audit.createdAt)}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className={`text-4xl font-bold ${scoreColor(audit.score)}`}>{audit.score}<span className="text-lg text-slate-400">/100</span></div>
              <div className="text-xs text-slate-500">{passed} of {applicable.length} checks passed</div>
            </div>
            <Link href={`/audit/new?${rerun.toString()}`} className={btnGhost}>Re-run</Link>
            <button onClick={remove} className={btnGhost}>Delete</button>
          </div>
        </div>

        {audit.weaknesses.length > 0 && (
          <section className={cardCls}>
            <h2 className="mb-3 font-semibold">SEO weaknesses</h2>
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
          <h2 className="mb-1 font-semibold">AI suggestions</h2>
          <p className="mb-4 text-sm text-slate-500">Edit, regenerate, copy or save each suggestion. Regenerate accepts an instruction such as &quot;make it shorter&quot;.</p>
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
                      <SuggestionCard key={s.id} auditId={audit.id} suggestion={s} onChange={updateSuggestion} />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className={cardCls}>
            <h2 className="mb-3 font-semibold">Rule-based checks</h2>
            <ul className="space-y-2 text-sm">
              {audit.checks.map((c) => (
                <li key={c.key} className={`flex items-start justify-between gap-3 ${c.applicable ? "" : "opacity-40"}`}>
                  <span>
                    <span className={c.pass ? "text-emerald-600" : "text-red-600"}>{!c.applicable ? "·" : c.pass ? "✓" : "✗"}</span> {c.label}
                  </span>
                  <span className="shrink-0 text-xs text-slate-500">{c.applicable ? c.detail : "n/a"}</span>
                </li>
              ))}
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
            <p className="mt-3 text-xs text-slate-500">{audit.page.wordCount} words analysed. Good density for the target keyword is roughly 0.5-2.5%.</p>
          </section>
        </div>

        <section className={cardCls}>
          <details>
            <summary className="cursor-pointer font-semibold">Agent trace ({audit.trace.length} steps{audit.providers.length ? ` · ${audit.providers.join(" + ")}` : ""})</summary>
            <div className="mt-4"><AgentTrace steps={audit.trace} /></div>
          </details>
        </section>
      </main>
    </>
  );
}
