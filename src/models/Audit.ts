import { Schema, model, models, type Model, type Types } from "mongoose";
import type {
  Check,
  KeywordStat,
  PageData,
  Suggestion,
  SuggestionType,
  TraceStep,
  Weakness,
} from "@/lib/types";

export interface SuggestionSub {
  _id: Types.ObjectId;
  type: SuggestionType;
  label: string;
  original: string;
  text: string;
  saved: boolean;
}

export interface AuditDoc {
  userId: Types.ObjectId;
  projectId: Types.ObjectId;
  inputType: "url" | "text";
  url?: string;
  targetKeyword: string;
  keywordConfidence?: number;
  relatedKeywords: string[];
  page: PageData;
  stats: { keywords: KeywordStat[]; checks: Check[] };
  score: number;
  weaknesses: Weakness[];
  suggestions: SuggestionSub[];
  trace: TraceStep[];
  providers: string[];
  createdAt: Date;
}

const SuggestionSchema = new Schema(
  {
    type: { type: String, enum: ["title", "meta", "heading", "keyword", "content"], required: true },
    label: { type: String, default: "" },
    original: { type: String, required: true },
    text: { type: String, required: true },
    saved: { type: Boolean, default: false },
  },
  { _id: true }
);

const AuditSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    inputType: { type: String, enum: ["url", "text"], required: true },
    url: String,
    targetKeyword: { type: String, required: true },
    keywordConfidence: Number,
    relatedKeywords: { type: [String], default: [] },
    page: { type: Schema.Types.Mixed, required: true }, // snapshot of the analysed page
    stats: { type: Schema.Types.Mixed, required: true }, // keyword stats + rule checks
    score: { type: Number, required: true },
    weaknesses: { type: [Schema.Types.Mixed], default: [] },
    suggestions: { type: [SuggestionSchema], default: [] },
    trace: { type: [Schema.Types.Mixed], default: [] }, // every agent step
    providers: { type: [String], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export const Audit = (models.Audit as Model<AuditDoc>) || model<AuditDoc>("Audit", AuditSchema as unknown as Schema<AuditDoc>);

export const toSuggestion = (s: SuggestionSub): Suggestion => ({
  id: String(s._id),
  type: s.type,
  label: s.label,
  original: s.original,
  text: s.text,
  saved: s.saved,
});
