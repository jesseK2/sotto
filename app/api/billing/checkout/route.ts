import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { userFromRequest } from "@/lib/auth";
import { PAID_PLANS } from "@/lib/plans";

export async function POST(req: NextRequest) {
  const user = userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { plan } = (await req.json().catch(() => ({}))) as { plan?: string };
  const target = PAID_PLANS.find((p) => p.id === plan);
  if (!target) {
    return NextResponse.json({ error: "Unknown plan." }, { status: 400 });
  }

  const key = process.env.STRIPE_SECRET_KEY;
  const priceId =
    plan === "pro" ? process.env.STRIPE_PRICE_PRO : process.env.STRIPE_PRICE_MAX;

  if (!key || !priceId) {
    return NextResponse.json(
      {
        error: "stripe-not-configured",
        message:
          "Add STRIPE_SECRET_KEY and " +
          (plan === "pro" ? "STRIPE_PRICE_PRO" : "STRIPE_PRICE_MAX") +
          " to .env to take payments.",
      },
      { status: 503 },
    );
  }

  const origin = req.nextUrl.origin;
  const form = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/dashboard?upgraded=1`,
    cancel_url: `${origin}/pricing?cancelled=1`,
    client_reference_id: user.id,
    customer_email: user.email,
    "subscription_data[metadata][userId]": user.id,
    "subscription_data[metadata][plan]": target.id,
    "metadata[userId]": user.id,
    "metadata[plan]": target.id,
    allow_promotion_codes: "true",
  });

  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  const json: any = await res.json();
  if (!res.ok) {
    console.error("[stripe]", json?.error?.message);
    return NextResponse.json(
      { error: json?.error?.message || "Stripe rejected the request." },
      { status: 502 },
    );
  }

  return NextResponse.json({ url: json.url });
}
