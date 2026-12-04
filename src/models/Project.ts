import { Schema, model, models, type Model, type Types } from "mongoose";

export interface ProjectDoc {
  userId: Types.ObjectId;
  name: string;
  url?: string;
  targetKeyword?: string;
  relatedKeywords: string[];
}

const ProjectSchema = new Schema<ProjectDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    url: String,
    targetKeyword: String,
    relatedKeywords: { type: [String], default: [] },
  },
  { timestamps: true }
);
ProjectSchema.index({ userId: 1, name: 1 }, { unique: true });

export const Project = (models.Project as Model<ProjectDoc>) || model<ProjectDoc>("Project", ProjectSchema);
