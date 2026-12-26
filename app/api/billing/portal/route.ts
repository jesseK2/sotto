import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { userFromRequest } from "@/lib/auth";

/**
 * Opens the Stripe billing portal, where a subscriber can change the payment
 * method, download invoices, or cancel. Cheap to call: Stripe mints a one-off
 * portal URL each time.
 */
export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const key = process.env.STRIPE_SECRET_KEY;
  if (process.env.PAYSTACK_SECRET_KEY && !key) {
    return NextResponse.json(
      {
        error: "no-billing-portal",
        message:
          "Paystack has no billing portal. Use Cancel renewal on the dashboard to stop the next charge; your plan ends on its renewal date.",
      },
      { status: 400 },
    );
  }
  if (!key) {
    return NextResponse.json(
      {
        error: "stripe-not-configured",
        message: "Add STRIPE_SECRET_KEY to .env to manage billing.",
      },
      { status: 503 },
    );
  }

  if (!user.stripe_customer_id) {
    return NextResponse.json(
      {
        error: "no-subscription",
        message:
          "This account has no paid subscription yet — pick a plan first.",
      },
      { status: 400 },
    );
  }

  const form = new URLSearchParams({
    customer: user.stripe_customer_id,
    return_url: `${req.nextUrl.origin}/dashboard`,
  });

  const res = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  const json: any = await res.json();
  if (!res.ok) {
    console.error("[stripe portal]", json?.error?.message);
    return NextResponse.json(
      {
        error: "portal-failed",
        message:
          json?.error?.message ||
          "Stripe could not open the billing portal. Check that a portal configuration is active in the Stripe dashboard.",
      },
      { status: 502 },
    );
  }

  return NextResponse.json({ url: json.url });
}
