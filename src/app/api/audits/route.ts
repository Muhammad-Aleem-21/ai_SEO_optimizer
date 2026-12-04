import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { runAgent } from "@/agent/agent";
import { getUserId, unauthorized } from "@/lib/auth";
import { connectDB } from "@/lib/db";
import type { AuditSummary, SavedSuggestion } from "@/lib/types";
import { Audit } from "@/models/Audit";
import { Project } from "@/models/Project";

export const maxDuration = 60; // seconds (Vercel); agent audits take 10-40s

// Simple in-memory limiter to protect your free API quota: 20 audits / hour / user.
const hits = new Map<string, number[]>();
function rateLimited(userId: string) {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < 3_600_000);
  const limited = recent.length >= 20;
  if (!limited) recent.push(now);
  hits.set(userId, recent);
  return limited;
}

const Body = z.object({
  projectName: z.string().trim().max(80).optional(),
  inputType: z.enum(["url", "text"]),
  url: z.string().trim().max(2000).optional(),
  content: z.string().max(200_000).optional(),
  targetKeyword: z.string().trim().max(100).default(""), // optional: the agent detects one if empty
  relatedKeywords: z.array(z.string().trim().min(1).max(100)).max(15).default([]),
});

/** GET /api/audits            -> audits, projects and saved suggestions for the dashboard
 *  GET /api/audits?projects=1 -> just the project list (used by the audit form) */
export async function GET(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return unauthorized();
  await connectDB();

  const projects = await Project.find({ userId }).sort({ updatedAt: -1 }).lean();
  const projectList = projects.map((p) => ({ id: String(p._id), name: p.name }));
  if (req.nextUrl.searchParams.get("projects")) return NextResponse.json({ projects: projectList });

  const docs = await Audit.find({ userId }).select("-page -trace -stats").sort({ createdAt: -1 }).limit(200).lean();
  const names = new Map(projectList.map((p) => [p.id, p.name]));

  const audits: AuditSummary[] = docs.map((a) => ({
    id: String(a._id),
    projectId: String(a.projectId),
    projectName: names.get(String(a.projectId)) ?? "Project",
    targetKeyword: a.targetKeyword,
    url: a.url,
    inputType: a.inputType,
    score: a.score,
    suggestionCount: a.suggestions.length,
    savedCount: a.suggestions.filter((s) => s.saved).length,
    createdAt: new Date(a.createdAt).toISOString(),
  }));

  const saved: SavedSuggestion[] = docs.flatMap((a) =>
    a.suggestions
      .filter((s) => s.saved)
      .map((s) => ({
        id: String(s._id),
        auditId: String(a._id),
        type: s.type,
        label: s.label,
        text: s.text,
        projectName: names.get(String(a.projectId)) ?? "Project",
        targetKeyword: a.targetKeyword,
      }))
  );

  return NextResponse.json({ audits, projects: projectList, saved: saved.slice(0, 12) });
}

/** POST /api/audits - runs the agent and streams its steps as newline-delimited JSON. */
export async function POST(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return unauthorized();

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  }
  const body = parsed.data;

  let url = body.url;
  if (body.inputType === "url") {
    if (!url) return NextResponse.json({ error: "Enter a page URL" }, { status: 400 });
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
      new URL(url);
    } catch {
      return NextResponse.json({ error: "That URL is not valid" }, { status: 400 });
    }
  } else if ((body.content ?? "").trim().length < 100) {
    return NextResponse.json({ error: "Paste at least 100 characters of content" }, { status: 400 });
  }

  if (rateLimited(userId)) {
    return NextResponse.json({ error: "Audit limit reached (20 per hour). Try again later." }, { status: 429 });
  }

  await connectDB();

  const keywords = [...new Set(body.relatedKeywords.filter((k) => k.toLowerCase() !== body.targetKeyword.toLowerCase()))];
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
        } catch {} // client disconnected - keep running so the audit is still saved
      };
      try {
        const result = await runAgent(
          {
            inputType: body.inputType,
            url,
            content: body.inputType === "text" ? body.content : undefined,
            targetKeyword: body.targetKeyword,
            relatedKeywords: keywords,
          },
          (step) => send({ type: "step", ...step })
        );

        let host = "";
        try {
          host = url ? new URL(url).hostname : "";
        } catch {}
        const projectName = body.projectName || host || "Untitled project";
        const project = await Project.findOneAndUpdate(
          { userId, name: projectName },
          { $set: { url, targetKeyword: result.targetKeyword, relatedKeywords: result.relatedKeywords } },
          { upsert: true, new: true }
        );

        const audit = await Audit.create({
          userId,
          projectId: project._id,
          inputType: body.inputType,
          url,
          targetKeyword: result.targetKeyword,
          relatedKeywords: result.relatedKeywords,
          page: { ...result.page, text: result.page.text.slice(0, 8000) },
          stats: { keywords: result.keywords, checks: result.checks },
          score: result.score,
          weaknesses: result.weaknesses,
          suggestions: result.suggestions,
          trace: result.trace,
          providers: result.providers,
        });
        send({ type: "done", id: String(audit._id) });
      } catch (e) {
        send({ type: "error", message: e instanceof Error ? e.message : "Audit failed" });
      } finally {
        try {
          controller.close();
        } catch {}
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-transform" },
  });
}
