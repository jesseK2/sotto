import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { userFromRequest } from "@/lib/auth";
import { isPolarId, polar } from "@/lib/polar";

/**
 * Opens the Polar customer portal for a dollar subscriber, where they can
 * change the card, download invoices, or cancel. Polar mints a one-off
 * session URL each time. Naira subscriptions go through Paystack, which has
 * no billing portal: those customers use Cancel renewal on the dashboard.
 */
export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  if (!process.env.POLAR_ACCESS_TOKEN) {
    return NextResponse.json(
      {
        error: "no-billing-portal",
        message: process.env.PAYSTACK_SECRET_KEY
          ? "Paystack has no billing portal. Use Cancel renewal on the dashboard to stop the next charge; your plan ends on its renewal date."
          : "Add POLAR_ACCESS_TOKEN to .env to manage billing.",
      },
      { status: process.env.PAYSTACK_SECRET_KEY ? 400 : 503 },
    );
  }

  const customerId = user.stripe_customer_id;
  if (!isPolarId(customerId)) {
    if (user.billing_email_token) {
      return NextResponse.json(
        {
          error: "no-billing-portal",
          message:
            "Paystack has no billing portal. Use Cancel renewal on the dashboard to stop the next charge; your plan ends on its renewal date.",
        },
        { status: 400 },
      );
    }
    return NextResponse.json(
      {
        error: "no-subscription",
        message:
          "This account has no paid subscription yet — pick a plan first.",
      },
      { status: 400 },
    );
  }

  const res = await polar("/customer-sessions/", {
    method: "POST",
    body: {
      customer_id: customerId,
      return_url: `${req.nextUrl.origin}/dashboard`,
    },
  });
  const url = res.json?.customer_portal_url as string | undefined;
  if (!res.ok || !url) {
    const message =
      (typeof res.json?.detail === "string" && res.json.detail) || "";
    console.error("[polar portal]", message || res.status);
    return NextResponse.json(
      {
        error: "portal-failed",
        message: message || "Polar could not open the billing portal. Please try again.",
      },
      { status: 502 },
    );
  }

  return NextResponse.json({ url });
}
