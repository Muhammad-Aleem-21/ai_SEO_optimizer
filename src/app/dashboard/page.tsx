"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import Navbar from "@/components/Navbar";
import ScoreChart from "@/components/ScoreChart";
import { api, btnGhost, btnPrimary, cardCls, fmtDate, inputCls, scoreColor } from "@/lib/client";
import type { AuditSummary, SavedSuggestion } from "@/lib/types";

interface DashboardData {
  audits: AuditSummary[]; // newest first
  projects: { id: string; name: string }[];
  saved: SavedSuggestion[];
  plan?: "free" | "pro";
  auditLimit?: number;
  auditsUsed?: number;
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [billingMsg, setBillingMsg] = useState("");
  const [upgrading, setUpgrading] = useState(false);
  const [projectId, setProjectId] = useState("all");

  const load = useCallback(() => {
    api<DashboardData>("/api/audits")
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load dashboard"));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkoutId = params.get("checkout_id");
    if (params.get("checkout") === "success" && checkoutId) {
      api<{ plan: string }>(`/api/billing?checkout_id=${encodeURIComponent(checkoutId)}`)
        .then(() => {
          setBillingMsg("Pro subscription activated via Polar! You can now generate unlimited audits.");
          load();
        })
        .catch((e) => setBillingMsg(e instanceof Error ? e.message : "Could not verify subscription payment"));
    }
  }, [load]);

  async function upgrade() {
    setUpgrading(true);
    setBillingMsg("");
    try {
      const res = await api<{ url?: string; alreadyPro?: boolean }>("/api/billing", { method: "POST" });
      if (res.url) window.location.href = res.url;
      else if (res.alreadyPro) load();
    } catch (e) {
      setBillingMsg(e instanceof Error ? e.message : "Could not start payment checkout");
    } finally {
      setUpgrading(false);
    }
  }

  const filtered = useMemo(
    () => (data ? data.audits.filter((a) => projectId === "all" || a.projectId === projectId) : []),
    [data, projectId]
  );
  const chartData = useMemo(
    () => [...filtered].reverse().map((a) => ({ date: fmtDate(a.createdAt), score: a.score })),
    [filtered]
  );

  const projectCards = useMemo(() => {
    if (!data) return [];
    return data.projects
      .map((p) => {
        const list = data.audits.filter((a) => a.projectId === p.id); // newest first
        return { ...p, count: list.length, latest: list[0]?.score, change: list.length > 1 ? list[0].score - list[1].score : null };
      })
      .filter((p) => p.count > 0);
  }, [data]);

  async function remove(id: string) {
    if (!confirm("Delete this audit?")) return;
    await api(`/api/audits/${id}`, { method: "DELETE" });
    load();
  }

  if (error) {
    return (
      <>
        <Navbar />
        <main className="mx-auto w-full max-w-6xl px-6 py-10 text-red-600">{error}</main>
      </>
    );
  }

  const total = data?.audits.length ?? 0;
  const avg = total ? Math.round(data!.audits.reduce((n, a) => n + a.score, 0) / total) : 0;
  const savedTotal = data?.audits.reduce((n, a) => n + a.savedCount, 0) ?? 0;

  const stats = [
    { label: "Audits", value: total },
    { label: "Projects", value: projectCards.length },
    { label: "Average score", value: total ? avg : "–" },
    { label: "Saved suggestions", value: savedTotal },
  ];

  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-6 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Dashboard</h1>
            {data && (
              <p className="mt-0.5 text-xs text-slate-500">
                {data.plan === "pro"
                  ? "Pro plan · Unlimited saved audits"
                  : `Free plan · ${data.auditsUsed ?? total} of ${data.auditLimit ?? 2} free audit results used`}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {data && data.plan !== "pro" && (data.auditsUsed ?? 0) >= (data.auditLimit ?? 2) && (
              <button onClick={upgrade} disabled={upgrading} className={btnGhost}>
                {upgrading ? "Opening checkout..." : "Pay & upgrade"}
              </button>
            )}
            <Link href="/audit/new" className={btnPrimary}>New audit</Link>
          </div>
        </div>

        {billingMsg && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-sm text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-200">
            {billingMsg}
          </div>
        )}

        {!data ? (
          <p className="text-slate-500">Loading...</p>
        ) : total === 0 ? (
          <div className={`${cardCls} py-14 text-center`}>
            <h2 className="text-lg font-semibold">No audits yet</h2>
            <p className="mt-1 text-sm text-slate-500">Run your first audit and the agent will analyse your page.</p>
            <Link href="/audit/new" className={`${btnPrimary} mt-5`}>Run your first audit</Link>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {stats.map((s) => (
                <div key={s.label} className={cardCls}>
                  <p className="text-sm text-slate-500">{s.label}</p>
                  <p className="mt-1 text-3xl font-bold">{s.value}</p>
                </div>
              ))}
            </div>

            <section className={cardCls}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-semibold">SEO score over time</h2>
                <select className={`${inputCls} !w-auto`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="all">All projects</option>
                  {projectCards.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <ScoreChart data={chartData} />
            </section>

            <section>
              <h2 className="mb-3 font-semibold">Projects</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {projectCards.map((p) => (
                  <button key={p.id} onClick={() => setProjectId(p.id)} className={`${cardCls} text-left transition hover:border-indigo-400`}>
                    <p className="font-medium">{p.name}</p>
                    <p className="mt-1 text-sm text-slate-500">{p.count} audit{p.count === 1 ? "" : "s"}</p>
                    <p className="mt-2 text-sm">
                      Latest score <span className={`font-semibold ${scoreColor(p.latest ?? 0)}`}>{p.latest}</span>
                      {p.change !== null && p.change !== 0 && (
                        <span className={`ml-2 text-xs ${p.change > 0 ? "text-emerald-600" : "text-red-600"}`}>{p.change > 0 ? "+" : ""}{p.change} vs previous</span>
                      )}
                    </p>
                  </button>
                ))}
              </div>
            </section>

            <section className={cardCls}>
              <h2 className="mb-3 font-semibold">Audit history</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-slate-500">
                    <tr><th className="pb-2 pr-4">Project</th><th className="pb-2 pr-4">Keyword</th><th className="pb-2 pr-4">Score</th><th className="pb-2 pr-4">Saved</th><th className="pb-2 pr-4">Date</th><th className="pb-2" /></tr>
                  </thead>
                  <tbody>
                    {filtered.map((a) => (
                      <tr key={a.id} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="py-2.5 pr-4 font-medium">{a.projectName}</td>
                        <td className="py-2.5 pr-4">{a.targetKeyword}</td>
                        <td className={`py-2.5 pr-4 font-semibold ${scoreColor(a.score)}`}>{a.score}</td>
                        <td className="py-2.5 pr-4">{a.savedCount}/{a.suggestionCount}</td>
                        <td className="py-2.5 pr-4 text-slate-500">{fmtDate(a.createdAt)}</td>
                        <td className="flex justify-end gap-2 py-2">
                          <Link href={`/audit/${a.id}`} className={btnGhost}>Open</Link>
                          <button onClick={() => remove(a.id)} className={btnGhost}>Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {data.saved.length > 0 && (
              <section className={cardCls}>
                <h2 className="mb-3 font-semibold">Saved suggestions</h2>
                <ul className="space-y-3">
                  {data.saved.map((s) => (
                    <li key={s.id} className="text-sm">
                      <div className="mb-0.5 flex items-center gap-2 text-xs text-slate-500">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium dark:bg-slate-800">{s.label}</span>
                        <Link href={`/audit/${s.auditId}`} className="hover:underline">{s.projectName} · {s.targetKeyword}</Link>
                      </div>
                      <p>{s.text}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}
