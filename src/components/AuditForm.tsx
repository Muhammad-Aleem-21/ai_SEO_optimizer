"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import AgentTrace from "@/components/AgentTrace";
import { api, btnGhost, btnPrimary, cardCls, inputCls } from "@/lib/client";
import type { TraceStep } from "@/lib/types";

export interface AuditFormInitial {
  projectName?: string;
  mode?: "url" | "text";
  url?: string;
  targetKeyword?: string;
  related?: string;
}

type StreamMsg =
  | ({ type: "step" } & TraceStep)
  | { type: "done"; id: string }
  | { type: "error"; message: string };

export default function AuditForm({ initial = {} }: { initial?: AuditFormInitial }) {
  const router = useRouter();
  const [projectName, setProjectName] = useState(initial.projectName ?? "");
  const [mode, setMode] = useState<"url" | "text">(initial.mode ?? "url");
  const [url, setUrl] = useState(initial.url ?? "");
  const [content, setContent] = useState("");
  const [target, setTarget] = useState(initial.targetKeyword ?? "");
  const [related, setRelated] = useState(initial.related ?? "");
  const [projects, setProjects] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<TraceStep[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ projects: { id: string; name: string }[] }>("/api/audits?projects=1")
      .then((d) => setProjects(d.projects.map((p) => p.name)))
      .catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSteps([]);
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
          targetKeyword: target,
          relatedKeywords: related.split(",").map((k) => k.trim()).filter(Boolean),
        }),
      });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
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
          if (msg.type === "step") setSteps((s) => [...s, msg]);
          else if (msg.type === "error") throw new Error(msg.message);
          else if (msg.type === "done") {
            finished = true;
            router.push(`/audit/${msg.id}`);
          }
        }
      }
      if (!finished) throw new Error("The connection closed before the audit finished. Please try again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audit failed");
      setRunning(false);
    }
  }

  const tab = (active: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium ${active ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`;

  return (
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

        <label className="block text-sm">
          <span className="mb-1 block font-medium">Target keyword <span className="font-normal text-slate-500">(optional)</span></span>
          <input className={inputCls} value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Leave empty and the AI will detect it" disabled={running} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Related keywords <span className="font-normal text-slate-500">(optional)</span></span>
          <input className={inputCls} value={related} onChange={(e) => setRelated(e.target.value)} placeholder="Comma separated, e.g. task tracking, team collaboration" disabled={running} />
        </label>

        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}

        <div className="flex gap-2">
          <button type="submit" disabled={running} className={btnPrimary}>{running ? "Agent is working..." : "Run audit"}</button>
          {!running && <button type="button" className={btnGhost} onClick={() => router.push("/dashboard")}>Cancel</button>}
        </div>
      </form>

      <aside className={`${cardCls} lg:col-span-2`}>
        <h2 className="mb-3 font-semibold">Agent activity</h2>
        {steps.length === 0 && !running ? (
          <p className="text-sm text-slate-500">When you run an audit, every step the agent takes appears here in real time.</p>
        ) : (
          <AgentTrace steps={steps} running={running} />
        )}
      </aside>
    </div>
  );
}
