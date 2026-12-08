"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import AuditReport from "@/components/AuditReport";
import { api, btnGhost, btnPrimary, cardCls, inputCls } from "@/lib/client";
import type { AuditDetail } from "@/lib/types";

const seoScoringPoints = [
  { label: "Non-empty <title> tag exists", pts: 8, scope: "URL / HTML" },
  { label: "Target keyword in <title>", pts: 7, scope: "URL / HTML" },
  { label: "Non-empty meta description exists", pts: 7, scope: "URL / HTML" },
  { label: "Target keyword in meta description", pts: 4, scope: "URL / HTML" },
  { label: "At least one non-empty H1 exists", pts: 7, scope: "All" },
  { label: "Target keyword in at least one H1", pts: 7, scope: "All" },
  { label: "Target keyword in first 100 words", pts: 5, scope: "All" },
  { label: "Keyword density 0.5%–2.5% (guideline)", pts: 7, scope: "All" },
  { label: "At least 2 descriptive H2 subheadings", pts: 5, scope: "All" },
  { label: "Target or related keyword in H2 or H3", pts: 5, scope: "All" },
  { label: "At least 300 words (content guideline)", pts: 7, scope: "All" },
  { label: "At least 50% of related keywords used", pts: 8, scope: "When present" },
  { label: "Informative images have descriptive alt text", pts: 7, scope: "When images > 0" },
  { label: "At least 2 crawlable internal links", pts: 8, scope: "URL only" },
  { label: "Target keyword in URL path (- or _)", pts: 8, scope: "URL only" },
];

export interface AuditFormInitial {
  projectName?: string;
  mode?: "url" | "text";
  url?: string;
}

type StreamMsg =
  | { type: "step" }
  | { type: "done"; id?: string; audit?: AuditDetail }
  | { type: "error"; message: string };

interface PlanMeta {
  projects: { id: string; name: string }[];
  plan: "free" | "pro";
  auditLimit: number;
  auditsUsed: number;
}

export default function AuditForm({
  initial = {},
  loggedIn = true,
}: {
  initial?: AuditFormInitial;
  loggedIn?: boolean;
}) {
  const router = useRouter();
  const [projectName, setProjectName] = useState(initial.projectName ?? "");
  const [mode, setMode] = useState<"url" | "text">(initial.mode ?? "url");
  const [url, setUrl] = useState(initial.url ?? "");
  const [content, setContent] = useState("");
  const [projects, setProjects] = useState<string[]>([]);
  const [planInfo, setPlanInfo] = useState<{ plan: "free" | "pro"; auditLimit: number; auditsUsed: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [paywall, setPaywall] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  const [guestAudit, setGuestAudit] = useState<AuditDetail | null>(null);

  useEffect(() => {
    if (!loggedIn) return;
    api<PlanMeta>("/api/audits?projects=1")
      .then((d) => {
        setProjects(d.projects.map((p) => p.name));
        setPlanInfo({ plan: d.plan, auditLimit: d.auditLimit, auditsUsed: d.auditsUsed });
      })
      .catch(() => {});
  }, [loggedIn]);

  async function startUpgrade() {
    setUpgrading(true);
    setError("");
    try {
      const data = await api<{ url?: string; alreadyPro?: boolean }>("/api/billing", { method: "POST" });
      if (data.alreadyPro) {
        setPaywall(false);
        setPlanInfo((p) => (p ? { ...p, plan: "pro" } : p));
      } else if (data.url) {
        window.location.href = data.url;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start payment checkout");
    } finally {
      setUpgrading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setPaywall(false);
    setRunning(true);

    try {
      const res = await fetch("/api/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectName: projectName || undefined,
          inputType: mode,
          url: mode === "url" ? url : undefined,
          content: mode === "text" ? content : undefined,
        }),
      });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 402 || data.code === "PAYMENT_REQUIRED") {
          setPaywall(true);
        }
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }

      // Read the newline-delimited JSON stream: each line is one agent step.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as StreamMsg;
          if (msg.type === "step") continue;
          else if (msg.type === "error") throw new Error(msg.message);
          else if (msg.type === "done") {
            finished = true;
            if (msg.id) {
              router.push(`/audit/${msg.id}`);
            } else if (msg.audit) {
              setGuestAudit(msg.audit);
              setRunning(false);
            }
          }
        }
      }
      if (!finished) throw new Error("The connection closed before the audit finished. Please try again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audit failed");
      setRunning(false);
    }
  }

  if (guestAudit) {
    return (
      <AuditReport
        audit={guestAudit}
        guest
        onNewAudit={() => {
          setGuestAudit(null);
          setError("");
        }}
      />
    );
  }

  const tab = (active: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium ${active ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`;

  return (
    <div className="space-y-4">
      {!loggedIn ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <strong>Guest mode:</strong> You can run audits multiple times without logging in, but nothing will be saved.
        </div>
      ) : (
        planInfo && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            <span>
              {planInfo.plan === "pro"
                ? "Pro plan · Unlimited saved audits"
                : `Free plan · ${planInfo.auditsUsed} of ${planInfo.auditLimit} free audit results used`}
            </span>
            {planInfo.plan === "free" && planInfo.auditsUsed >= planInfo.auditLimit && (
              <button type="button" onClick={startUpgrade} disabled={upgrading} className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                {upgrading ? "Opening checkout..." : "Upgrade to Pro for unlimited audits"}
              </button>
            )}
          </div>
        )
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <form onSubmit={submit} className={`${cardCls} space-y-4 lg:col-span-3`}>
          <h1 className="text-xl font-semibold">New SEO audit</h1>

          <label className="block text-sm">
            <span className="mb-1 block font-medium">Project name</span>
            <input
              list="project-names"
              className={inputCls}
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="e.g. Pricing page (defaults to the site's domain)"
              disabled={running}
            />
            <datalist id="project-names">{projects.map((p) => <option key={p} value={p} />)}</datalist>
          </label>

          <div>
            <div className="mb-2 flex gap-2">
              <button type="button" className={tab(mode === "url")} onClick={() => setMode("url")} disabled={running}>Page URL</button>
              <button type="button" className={tab(mode === "text")} onClick={() => setMode("text")} disabled={running}>Paste content</button>
            </div>
            {mode === "url" ? (
              <input className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/your-page" required disabled={running} />
            ) : (
              <textarea
                className={`${inputCls} h-48 font-mono`}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Paste your page content here. Plain text, Markdown headings (# H1, ## H2) or full HTML all work."
                required
                disabled={running}
              />
            )}
          </div>

          {error && (
            <div className="space-y-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
              <p>{error}</p>
              {paywall && (
                <button type="button" onClick={startUpgrade} disabled={upgrading} className={btnPrimary}>
                  {upgrading ? "Opening checkout..." : "Pay & upgrade to Pro"}
                </button>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <button type="submit" disabled={running} className={btnPrimary}>{running ? "Agent is working..." : "Run audit"}</button>
            {!running && (
              <button type="button" className={btnGhost} onClick={() => router.push(loggedIn ? "/dashboard" : "/")}>
                Cancel
              </button>
            )}
          </div>
        </form>

        <aside className={`${cardCls} lg:col-span-2`}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-semibold">SEO scoring criteria</h2>
            <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
              100 pts max
            </span>
          </div>
          {running && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-200">
              <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
              <span>Analyzing page, scoring 15 SEO checks, and writing recommendations...</span>
            </div>
          )}
          <p className="mb-3 text-xs text-slate-500">
            Your 0–100 score is calculated from the applicable checks below (unused criteria like URL checks on pasted text are excluded).
          </p>
          <ul className="space-y-1.5 text-xs">
            {seoScoringPoints.map((item) => (
              <li key={item.label} className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1 last:border-0 last:pb-0 dark:border-slate-800">
                <span className="text-slate-700 dark:text-slate-300">{item.label}</span>
                <span className="shrink-0 font-mono text-slate-500">
                  {item.pts} pts
                </span>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
