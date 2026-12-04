import mongoose from "mongoose";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { regenerateOne } from "@/agent/agent";
import { getUserId, unauthorized } from "@/lib/auth";
import { connectDB } from "@/lib/db";
import type { AuditDetail } from "@/lib/types";
import { Audit, toSuggestion } from "@/models/Audit";
import { Project } from "@/models/Project";

export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "Audit not found" }, { status: 404 });

/** GET - full audit with suggestions, checks and agent trace. */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const userId = await getUserId();
  if (!userId) return unauthorized();
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return notFound();
  await connectDB();

  const a = await Audit.findOne({ _id: id, userId }).lean();
  if (!a) return notFound();
  const project = await Project.findById(a.projectId).lean();

  const detail: AuditDetail = {
    id: String(a._id),
    projectId: String(a.projectId),
    projectName: project?.name ?? "Project",
    inputType: a.inputType,
    url: a.url,
    targetKeyword: a.targetKeyword,
    relatedKeywords: a.relatedKeywords,
    page: a.page,
    keywords: a.stats.keywords,
    checks: a.stats.checks,
    score: a.score,
    weaknesses: a.weaknesses,
    suggestions: a.suggestions.map(toSuggestion),
    trace: a.trace,
    providers: a.providers,
    createdAt: new Date(a.createdAt).toISOString(),
  };
  return NextResponse.json({ audit: detail });
}

const PatchBody = z.object({
  suggestionId: z.string(),
  text: z.string().trim().min(1).max(2000).optional(),
  saved: z.boolean().optional(),
});

/** PATCH - edit a suggestion's text and/or toggle its saved flag. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const userId = await getUserId();
  if (!userId) return unauthorized();
  const { id } = await params;
  const parsed = PatchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(parsed.data.suggestionId)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const { suggestionId, text, saved } = parsed.data;
  const set: Record<string, unknown> = {};
  if (text !== undefined) set["suggestions.$.text"] = text;
  if (saved !== undefined) set["suggestions.$.saved"] = saved;
  if (Object.keys(set).length === 0) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });

  await connectDB();
  const res = await Audit.updateOne({ _id: id, userId, "suggestions._id": suggestionId }, { $set: set });
  if (res.matchedCount === 0) return notFound();
  return NextResponse.json({ ok: true });
}

const PostBody = z.object({
  action: z.literal("regenerate"),
  suggestionId: z.string(),
  instruction: z.string().trim().max(300).optional(),
});

/** POST {action:"regenerate"} - ask the AI to rewrite one suggestion, optionally with an instruction. */
export async function POST(req: NextRequest, { params }: Ctx) {
  const userId = await getUserId();
  if (!userId) return unauthorized();
  const { id } = await params;
  const parsed = PostBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(parsed.data.suggestionId)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  await connectDB();

  const audit = await Audit.findOne({ _id: id, userId }).lean();
  const current = audit?.suggestions.find((s) => String(s._id) === parsed.data.suggestionId);
  if (!audit || !current) return notFound();

  try {
    const { text } = await regenerateOne({
      page: audit.page,
      target: audit.targetKeyword,
      related: audit.relatedKeywords,
      type: current.type,
      label: current.label,
      current: current.text,
      instruction: parsed.data.instruction || undefined,
    });
    await Audit.updateOne(
      { _id: id, userId, "suggestions._id": parsed.data.suggestionId },
      { $set: { "suggestions.$.text": text } }
    );
    return NextResponse.json({ suggestion: toSuggestion({ ...current, text }) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Regeneration failed" }, { status: 502 });
  }
}

/** DELETE - remove an audit. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const userId = await getUserId();
  if (!userId) return unauthorized();
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return notFound();
  await connectDB();
  const res = await Audit.deleteOne({ _id: id, userId });
  if (res.deletedCount === 0) return notFound();
  return NextResponse.json({ ok: true });
}
