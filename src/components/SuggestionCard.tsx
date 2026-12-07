"use client";

import { useState } from "react";
import { api, btnPrimary, inputCls } from "@/lib/client";
import { LIMITS, type Suggestion } from "@/lib/types";

function lengthBadge(type: Suggestion["type"], len: number) {
  const [min, max] = type === "title" ? [LIMITS.titleMin, LIMITS.titleMax] : type === "meta" ? [LIMITS.metaMin, LIMITS.metaMax] : [0, 0];
  if (!max) return null;
  const ok = len >= min && len <= max;
  return (
    <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${ok ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"}`}>
      {len} / {min}-{max} chars
    </span>
  );
}

/** One AI suggestion with Edit, Regenerate, Copy and Save actions. */
export default function SuggestionCard({
  auditId,
  suggestion,
  onChange,
  readOnly = false,
}: {
  auditId: string;
  suggestion: Suggestion;
  onChange: (s: Suggestion) => void;
  readOnly?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(suggestion.text);
  const [askRegen, setAskRegen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<"" | "edit" | "regen" | "save">("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  const url = `/api/audits/${auditId}`;

  async function saveEdit() {
    const text = draft.trim();
    if (!text) return;
    setBusy("edit");
    setError("");
    try {
      await api(url, { method: "PATCH", json: { suggestionId: suggestion.id, text } });
      onChange({ ...suggestion, text });
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy("");
    }
  }

  async function regenerate() {
    setBusy("regen");
    setError("");
    try {
      const data = await api<{ suggestion: Suggestion }>(url, {
        method: "POST",
        json: { action: "regenerate", suggestionId: suggestion.id, instruction: instruction || undefined },
      });
      onChange(data.suggestion);
      setDraft(data.suggestion.text);
      setAskRegen(false);
      setInstruction("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not regenerate");
    } finally {
      setBusy("");
    }
  }

  async function toggleSaved() {
    setBusy("save");
    setError("");
    try {
      await api(url, { method: "PATCH", json: { suggestionId: suggestion.id, saved: !suggestion.saved } });
      onChange({ ...suggestion, saved: !suggestion.saved });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy("");
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(suggestion.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Copy is blocked by the browser. Select the text and copy manually.");
    }
  }

  const small = "rounded-md px-2.5 py-1 text-xs font-medium";
  const ghostSmall = `${small} border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`;

  return (
    <div className={`rounded-lg border p-3 ${suggestion.saved ? "border-indigo-300 bg-indigo-50/50 dark:border-indigo-800 dark:bg-indigo-950/30" : "border-slate-200 dark:border-slate-800"}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">{suggestion.label}</span>
        {lengthBadge(suggestion.type, suggestion.text.length)}
        {suggestion.saved && <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400">Saved</span>}
      </div>

      {editing ? (
        <textarea className={`${inputCls} h-24`} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
      ) : (
        <p className="text-sm leading-relaxed">{suggestion.text}</p>
      )}

      {askRegen && (
        <div className="mt-2 flex gap-2">
          <input
            className={inputCls}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && regenerate()}
            placeholder='Optional instruction, e.g. "make it shorter" or "more casual"'
          />
          <button className={`${btnPrimary} shrink-0`} onClick={regenerate} disabled={busy === "regen"}>
            {busy === "regen" ? "Working..." : "Go"}
          </button>
        </div>
      )}

      {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {!readOnly &&
          (editing ? (
            <>
              <button className={`${small} bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50`} onClick={saveEdit} disabled={busy === "edit"}>
                {busy === "edit" ? "Saving..." : "Save edit"}
              </button>
              <button className={ghostSmall} onClick={() => { setEditing(false); setDraft(suggestion.text); }}>Cancel</button>
            </>
          ) : (
            <button className={ghostSmall} onClick={() => { setDraft(suggestion.text); setEditing(true); }}>Edit</button>
          ))}
        {!readOnly && (
          <button className={ghostSmall} onClick={() => setAskRegen((v) => !v)} disabled={busy === "regen"}>Regenerate</button>
        )}
        <button className={ghostSmall} onClick={copy}>{copied ? "Copied" : "Copy"}</button>
        {!readOnly && (
          <button className={`${ghostSmall} ${suggestion.saved ? "!border-indigo-500 !text-indigo-600 dark:!text-indigo-400" : ""}`} onClick={toggleSaved} disabled={busy === "save"}>
            {suggestion.saved ? "Unsave" : "Save"}
          </button>
        )}
      </div>
    </div>
  );
}

