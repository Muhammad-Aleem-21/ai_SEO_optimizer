import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { clearAuthCookie, getUserId, setAuthCookie, unauthorized } from "@/lib/auth";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"));

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("register"),
    name: z.string().trim().max(60).optional(),
    email,
    password: z.string().min(8, "Password must be at least 8 characters").max(100),
  }),
  z.object({ action: z.literal("login"), email, password: z.string().min(1).max(100) }),
  z.object({ action: z.literal("logout") }),
]);

function authErrorResponse(err: unknown) {
  console.error("Auth route error:", err);
  const msg = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : "";
  if (msg.includes("MONGODB_URI")) {
    return NextResponse.json({ error: "Server configuration error: MONGODB_URI is missing." }, { status: 500 });
  }
  if (msg.includes("JWT_SECRET")) {
    return NextResponse.json({ error: "Server configuration error: JWT_SECRET is missing or too short." }, { status: 500 });
  }
  if (name === "MongooseServerSelectionError" || /ENOTFOUND|ECONNREFUSED|querySrv|Server selection timed out/i.test(msg)) {
    return NextResponse.json(
      { error: "Database connection failed. Check MONGODB_URI and allow 0.0.0.0/0 in MongoDB Atlas Network Access." },
      { status: 500 }
    );
  }
  const safeMsg = msg.replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "[redacted]");
  return NextResponse.json({ error: safeMsg || "Authentication failed on server" }, { status: 500 });
}

export async function POST(req: Request) {
  try {
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
    }
    const body = parsed.data;

    if (body.action === "logout") {
      await clearAuthCookie();
      return NextResponse.json({ ok: true });
    }

    await connectDB();

    if (body.action === "register") {
      if (await User.exists({ email: body.email })) {
        return NextResponse.json({ error: "An account with this email already exists" }, { status: 409 });
      }
      const user = await User.create({
        name: body.name || undefined,
        email: body.email,
        passwordHash: await bcrypt.hash(body.password, 12),
      });
      await setAuthCookie(String(user._id));
      return NextResponse.json({ user: { id: String(user._id), email: user.email, name: user.name } }, { status: 201 });
    }

    // login
    const user = await User.findOne({ email: body.email });
    const ok = user ? await bcrypt.compare(body.password, user.passwordHash) : false;
    if (!user || !ok) return NextResponse.json({ error: "Incorrect email or password" }, { status: 401 });
    await setAuthCookie(String(user._id));
    return NextResponse.json({ user: { id: String(user._id), email: user.email, name: user.name } });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/** Returns the current user, or 401. */
export async function GET() {
  try {
    const userId = await getUserId();
    if (!userId) return unauthorized();
    await connectDB();
    const user = await User.findById(userId).lean();
    if (!user) return unauthorized();
    return NextResponse.json({ user: { id: String(user._id), email: user.email, name: user.name } });
  } catch (err) {
    return authErrorResponse(err);
  }
}
