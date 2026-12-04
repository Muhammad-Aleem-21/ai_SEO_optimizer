import { Schema, model, models, type Model } from "mongoose";

export interface UserDoc {
  name?: string;
  email: string;
  passwordHash: string;
}

const UserSchema = new Schema<UserDoc>(
  {
    name: { type: String, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
  },
  { timestamps: true }
);

export const User = (models.User as Model<UserDoc>) || model<UserDoc>("User", UserSchema);
