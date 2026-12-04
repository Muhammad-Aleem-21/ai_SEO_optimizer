import Link from "next/link";
import { btnGhost, btnPrimary } from "@/lib/client";

const steps = [
  { n: "1", title: "Plan", text: "The agent reads your page and keywords, then decides which tools to run." },
  { n: "2", title: "Investigate", text: "It fetches the page, measures keyword usage and runs technical SEO checks." },
  { n: "3", title: "Write", text: "It drafts titles, meta descriptions, headings and content recommendations." },
  { n: "4", title: "Review", text: "A critic verifies length and keyword rules and sends weak drafts back for a rewrite." },
];

export default function Home() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-6">
      <header className="flex items-center justify-between py-6">
        <span className="text-lg font-semibold">AI SEO Optimizer</span>
        <nav className="flex gap-2">
          <Link href="/login" className={btnGhost}>Log in</Link>
          <Link href="/register" className={btnPrimary}>Get started</Link>
        </nav>
      </header>

      <main className="flex-1 py-16">
        <h1 className="max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
          An AI agent that audits your page and writes the SEO fixes.
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-slate-600 dark:text-slate-400">
          Paste a URL or your content, add your target keywords, and watch the agent investigate, write and
          double-check optimized titles, meta descriptions and headings. Edit, regenerate, copy and save the results.
        </p>
        <div className="mt-8 flex gap-3">
          <Link href="/register" className={btnPrimary}>Run your first audit</Link>
          <Link href="/login" className={btnGhost}>I have an account</Link>
        </div>

        <h2 className="mt-20 text-xl font-semibold">How the agent works</h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s) => (
            <div key={s.n} className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600 text-sm font-semibold text-white">{s.n}</div>
              <h3 className="mt-3 font-semibold">{s.title}</h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{s.text}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
