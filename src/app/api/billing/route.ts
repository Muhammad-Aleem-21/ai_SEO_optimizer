import { NextResponse, type NextRequest } from "next/server";
import { getUserId, unauthorized } from "@/lib/auth";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";

function safepayConfig() {
  const apiKey = process.env.SAFEPAY_API_KEY?.trim();
  const secretKey = process.env.SAFEPAY_SECRET_KEY?.trim();
  const isProd = process.env.SAFEPAY_ENV?.trim() === "production";
  const apiBase = isProd ? "https://api.getsafepay.com" : "https://sandbox.api.getsafepay.com";
  const checkoutBase = process.env.SAFEPAY_CHECKOUT_URL?.trim() || `${apiBase}/components`;
  const currency = process.env.SAFEPAY_CURRENCY?.trim() || "PKR";
  const amount = Number(process.env.SAFEPAY_PRO_AMOUNT?.trim() || 200000); // default PKR 2,000 (in paisas)
  return { apiKey, secretKey, isProd, apiBase, checkoutBase, currency, amount };
}

function safepayErr(status: number, json: Record<string, unknown>, raw: string): string {
  const statusObj = json?.status as { errors?: unknown[]; message?: string } | undefined;
  const firstErr = statusObj?.errors?.[0];
  const errStr =
    typeof firstErr === "string"
      ? firstErr
      : firstErr && typeof firstErr === "object"
        ? JSON.stringify(firstErr)
        : undefined;
  const msg = errStr || (json?.message as string) || statusObj?.message || raw.slice(0, 200);
  return `Safepay error (${status}): ${msg || "Could not initialize checkout"}`;
}

async function fetchPassportToken(apiBase: string, secretKey: string): Promise<{ token?: string; err?: string }> {
  const res = await fetch(`${apiBase}/client/passport/v1/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-SFPY-MERCHANT-SECRET": secretKey,
    },
    body: JSON.stringify({}),
  });
  const raw = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(raw);
  } catch {}
  if (!res.ok) return { err: safepayErr(res.status, json, raw) };
  const data = json?.data;
  const token =
    typeof data === "string"
      ? data
      : data && typeof data === "object"
        ? ((data as { token?: string }).token ?? undefined)
        : undefined;
  return token ? { token } : { err: `Safepay passport response missing token: ${raw.slice(0, 180)}` };
}

/** POST /api/billing - creates a Safepay (Pakistan) checkout URL supporting cards, JazzCash, Easypaisa, and Raast. */
export async function POST(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return unauthorized();

  const cfg = safepayConfig();
  if (!cfg.apiKey || !cfg.secretKey) {
    return NextResponse.json(
      {
        error:
          "Safepay payment checkout is not configured yet. Set SAFEPAY_API_KEY and SAFEPAY_SECRET_KEY in environment variables to accept payments in Pakistan.",
      },
      { status: 503 }
    );
  }

  await connectDB();
  const user = await User.findById(userId).select("plan").lean();
  if (!user) return unauthorized();
  if (user.plan === "pro") {
    return NextResponse.json({ alreadyPro: true });
  }

  let tracker: string | undefined;
  let tbt: string | undefined;
  const errors: string[] = [];

  // 1. Try Safepay v3 session setup
  const v3Res = await fetch(`${cfg.apiBase}/order/payments/v3/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-SFPY-MERCHANT-SECRET": cfg.secretKey,
    },
    body: JSON.stringify({
      merchant_api_key: cfg.apiKey,
      intent: "CYBERSOURCE",
      mode: "payment",
      currency: cfg.currency,
      amount: cfg.amount,
      entry_mode: "raw",
    }),
  });
  const v3Raw = await v3Res.text();
  let v3Json: Record<string, unknown> = {};
  try {
    v3Json = JSON.parse(v3Raw);
  } catch {}

  if (v3Res.ok) {
    const data = v3Json?.data as { tracker?: { token?: string }; passport?: { token?: string }; token?: string } | undefined;
    tracker = data?.tracker?.token ?? data?.token;
    tbt = data?.passport?.token;
  } else {
    errors.push(safepayErr(v3Res.status, v3Json, v3Raw));
  }

  // 2. Fallback to Safepay /order/v1/init if v3 did not return a tracker
  if (!tracker) {
    const v1Res = await fetch(`${cfg.apiBase}/order/v1/init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client: cfg.apiKey,
        amount: cfg.amount / 100,
        currency: cfg.currency,
        environment: cfg.isProd ? "production" : "sandbox",
      }),
    });
    const v1Raw = await v1Res.text();
    let v1Json: Record<string, unknown> = {};
    try {
      v1Json = JSON.parse(v1Raw);
    } catch {}
    if (v1Res.ok) {
      tracker = (v1Json?.data as { token?: string } | undefined)?.token;
    } else {
      errors.push(safepayErr(v1Res.status, v1Json, v1Raw));
    }
  }

  if (!tracker) {
    return NextResponse.json(
      { error: errors.join(" | ") || "Could not initialize Safepay checkout" },
      { status: 502 }
    );
  }

  if (!tbt) {
    const p = await fetchPassportToken(cfg.apiBase, cfg.secretKey);
    if (p.token) tbt = p.token;
  }

  await User.updateOne({ _id: userId }, { $set: { safepayTracker: tracker } });

  const origin = req.nextUrl.origin;
  const params = new URLSearchParams({
    env: cfg.isProd ? "production" : "sandbox",
    beacon: tracker,
    source: "custom",
    redirect_url: `${origin}/dashboard?checkout=success&tracker=${encodeURIComponent(tracker)}`,
    cancel_url: `${origin}/dashboard?checkout=cancelled`,
  });
  if (tbt) params.set("tbt", tbt);

  return NextResponse.json({ url: `${cfg.checkoutBase}?${params.toString()}` });
}

/** GET /api/billing?tracker=... - verifies a completed Safepay tracker server-side and activates Pro. */
export async function GET(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return unauthorized();

  const tracker = req.nextUrl.searchParams.get("tracker");
  const cfg = safepayConfig();
  if (!tracker || !cfg.secretKey) {
    return NextResponse.json({ error: "Missing tracker or Safepay configuration" }, { status: 400 });
  }

  await connectDB();
  const user = await User.findById(userId).select("plan safepayTracker").lean();
  if (!user) return unauthorized();
  if (user.plan === "pro") return NextResponse.json({ plan: "pro" });
  if (!user.safepayTracker || user.safepayTracker !== tracker) {
    return NextResponse.json({ error: "Payment tracker does not match this account" }, { status: 403 });
  }

  let res = await fetch(`${cfg.apiBase}/order/payments/v3/${encodeURIComponent(tracker)}`, {
    headers: { "X-SFPY-MERCHANT-SECRET": cfg.secretKey },
  });
  if (!res.ok) {
    res = await fetch(`${cfg.apiBase}/reporter/api/v1/payments/${encodeURIComponent(tracker)}`, {
      headers: { "X-SFPY-MERCHANT-SECRET": cfg.secretKey },
    });
  }
  const raw = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(raw);
  } catch {}
  if (!res.ok) {
    return NextResponse.json({ error: safepayErr(res.status, json, raw) }, { status: 502 });
  }

  const data = json?.data as { tracker?: { state?: string }; state?: string } | undefined;
  const state = String(data?.tracker?.state ?? data?.state ?? "").toUpperCase();
  if (!["TRACKER_SUCCESS", "TRACKER_ENDED", "PAID"].includes(state)) {
    return NextResponse.json({ error: `Payment not completed yet (status: ${state || "PENDING"})` }, { status: 402 });
  }

  await User.updateOne({ _id: userId }, { $set: { plan: "pro" }, $unset: { safepayTracker: 1 } });
  return NextResponse.json({ plan: "pro" });
}
