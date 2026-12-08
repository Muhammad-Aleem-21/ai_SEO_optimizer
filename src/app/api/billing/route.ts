import { NextResponse, type NextRequest } from "next/server";
import { getUserId, unauthorized } from "@/lib/auth";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";

function polarConfig() {
  const accessToken = process.env.POLAR_ACCESS_TOKEN?.trim();
  const productId = process.env.POLAR_PRODUCT_ID?.trim();
  const isProd = process.env.POLAR_ENV?.trim() === "production";
  const apiBase = isProd ? "https://api.polar.sh" : "https://sandbox-api.polar.sh";
  return { accessToken, productId, apiBase };
}

function polarErr(status: number, json: Record<string, unknown>, raw: string): string {
  const detail = json?.detail;
  const msg =
    typeof detail === "string"
      ? detail
      : Array.isArray(detail) && detail[0] && typeof detail[0] === "object"
        ? ((detail[0] as { msg?: string }).msg ?? JSON.stringify(detail[0]))
        : (json?.error_description as string) || (json?.error as string) || raw.slice(0, 200);
  return `Polar error (${status}): ${msg || "Request failed"}`;
}

/** POST /api/billing - creates a Polar.sh subscription checkout session (sandbox by default). */
export async function POST(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return unauthorized();

  const cfg = polarConfig();
  if (!cfg.accessToken || !cfg.productId) {
    return NextResponse.json(
      {
        error:
          "Polar.sh billing is not configured yet. Set POLAR_ACCESS_TOKEN and POLAR_PRODUCT_ID in .env.local (or Vercel environment variables).",
      },
      { status: 503 }
    );
  }

  await connectDB();
  const user = await User.findById(userId).select("email name plan").lean();
  if (!user) return unauthorized();
  if (user.plan === "pro") {
    return NextResponse.json({ alreadyPro: true });
  }

  const origin = req.nextUrl.origin;
  const res = await fetch(`${cfg.apiBase}/v1/checkouts/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      products: [cfg.productId],
      external_customer_id: userId,
      customer_email: user.email,
      ...(user.name ? { customer_name: user.name } : {}),
      success_url: `${origin}/dashboard?checkout=success&checkout_id={CHECKOUT_ID}`,
      return_url: `${origin}/dashboard?checkout=cancelled`,
    }),
  });

  const raw = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(raw);
  } catch {}

  const checkoutId = typeof json?.id === "string" ? json.id : undefined;
  const url = typeof json?.url === "string" ? json.url : undefined;
  if (!res.ok || !checkoutId || !url) {
    return NextResponse.json({ error: polarErr(res.status, json, raw) }, { status: 502 });
  }

  await User.updateOne({ _id: userId }, { $set: { polarCheckoutId: checkoutId } });
  return NextResponse.json({ url });
}

/** GET /api/billing?checkout_id=... - verifies a completed Polar.sh checkout session and activates Pro. */
export async function GET(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return unauthorized();

  const checkoutId = req.nextUrl.searchParams.get("checkout_id");
  const cfg = polarConfig();
  if (!checkoutId || !cfg.accessToken) {
    return NextResponse.json({ error: "Missing checkout_id or Polar configuration" }, { status: 400 });
  }

  await connectDB();
  const user = await User.findById(userId).select("plan polarCheckoutId").lean();
  if (!user) return unauthorized();
  if (user.plan === "pro") return NextResponse.json({ plan: "pro" });

  const fetchCheckout = async () => {
    const r = await fetch(`${cfg.apiBase}/v1/checkouts/${encodeURIComponent(checkoutId)}`, {
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
    });
    const text = await r.text();
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(text);
    } catch {}
    return { r, text, data };
  };

  const { r: res, text: raw, data: initialJson } = await fetchCheckout();
  let json = initialJson;
  if (!res.ok) {
    return NextResponse.json({ error: polarErr(res.status, json, raw) }, { status: 502 });
  }

  const extId = typeof json?.external_customer_id === "string" ? json.external_customer_id : undefined;
  if (extId !== userId && user.polarCheckoutId !== checkoutId) {
    return NextResponse.json({ error: "Checkout session does not belong to this account" }, { status: 403 });
  }

  let status = String(json?.status ?? "").toLowerCase();
  // Polar transitions confirmed -> succeeded shortly after redirect; retry once briefly if confirmed.
  if (status === "confirmed") {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const retry = await fetchCheckout();
    if (retry.r.ok) {
      json = retry.data;
      status = String(json?.status ?? "").toLowerCase();
    }
  }

  if (status !== "succeeded" && status !== "confirmed") {
    return NextResponse.json({ error: `Subscription payment not completed yet (status: ${status || "open"})` }, { status: 402 });
  }

  const update: Record<string, unknown> = { plan: "pro" };
  if (typeof json?.customer_id === "string") update.polarCustomerId = json.customer_id;
  if (typeof json?.subscription_id === "string") update.polarSubscriptionId = json.subscription_id;

  await User.updateOne({ _id: userId }, { $set: update, $unset: { polarCheckoutId: 1 } });
  return NextResponse.json({ plan: "pro" });
}
