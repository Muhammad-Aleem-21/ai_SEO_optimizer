import { Schema, model, models, type Model } from "mongoose";
import type { UserPlan } from "@/lib/plans";

export interface UserDoc {
  name?: string;
  email: string;
  passwordHash: string;
  plan?: UserPlan;
  auditsUsed?: number;
  polarCheckoutId?: string;
  polarCustomerId?: string;
  polarSubscriptionId?: string;
}

const UserSchema = new Schema<UserDoc>(
  {
    name: { type: String, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    plan: { type: String, enum: ["free", "pro"], default: "free" },
    auditsUsed: { type: Number, default: 0 },
    polarCheckoutId: { type: String },
    polarCustomerId: { type: String },
    polarSubscriptionId: { type: String },
  },
  { timestamps: true }
);

export const User = (models.User as Model<UserDoc>) || model<UserDoc>("User", UserSchema);
