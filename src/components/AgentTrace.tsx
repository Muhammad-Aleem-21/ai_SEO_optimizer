import type { TraceStep } from "@/lib/types";

const styles: Record<string, string> = {
  start: "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200",
  think: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300",
  tool: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
  auto: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  write: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300",
  critic: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  warn: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
  done: "bg-emerald-600 text-white",
};

/** Shows each step the agent took, live while running or replayed from a saved audit. */
export default function AgentTrace({ steps, running = false }: { steps: TraceStep[]; running?: boolean }) {
  return (
    <ol className="space-y-2">
      {steps.map((s, i) => (
        <li key={i} className="flex items-start gap-3 text-sm">
          <span className={`mt-0.5 w-14 shrink-0 rounded-md px-2 py-0.5 text-center text-xs font-medium ${styles[s.step] ?? styles.start}`}>
            {s.step}
          </span>
          <span className="min-w-0 flex-1 break-words text-slate-700 dark:text-slate-300">{s.detail}</span>
          <time className="shrink-0 text-xs text-slate-400">{new Date(s.at).toLocaleTimeString()}</time>
        </li>
      ))}
      {running && (
        <li className="flex items-center gap-3 text-sm text-slate-500">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
          Agent is working...
        </li>
      )}
    </ol>
  );
}
