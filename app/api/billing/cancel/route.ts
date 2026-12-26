import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { userFromRequest } from "@/lib/auth";
import { stopRenewal } from "@/lib/db";

/**
 * Stops a Paystack subscription from renewing. The account keeps the plan
 * until period_ends_at, then drops to free.
 *
 * Paystack needs two values to disable a subscription: the subscription code
 * (SUB_...) and the customer's email token. The webhook saves both from
 * charge.success or subscription.create. This route never looks them up by
 * email: an email can match the wrong subscription, and a cancel must hit the
 * one this account paid for.
 */

async function paystack(path: string, init: RequestInit = {}) {
  const res = await fetch(`https://api.paystack.co${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      "content-type": "application/json",
      ...(init.headers || {}),
    },
  });
  const json: any = await res.json().catch(() => ({}));
  return {
    ok: res.ok && json?.status !== false,
    data: json?.data,
    message: json?.message,
  };
}

export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  if (!process.env.PAYSTACK_SECRET_KEY) {
    return NextResponse.json(
      {
        error: "billing-not-configured",
        message: "Cancelling from the dashboard needs PAYSTACK_SECRET_KEY.",
      },
      { status: 503 },
    );
  }

  if (user.plan === "free") {
    return NextResponse.json(
      { error: "no-subscription", message: "This account has no paid plan." },
      { status: 400 },
    );
  }

  if (user.renewal_stopped) {
    return NextResponse.json({ ok: true, alreadyStopped: true });
  }

  const code = user.stripe_subscription_id;
  const token = user.billing_email_token;
  if (!code || !token) {
    return NextResponse.json(
      {
        error: "subscription-pending",
        message:
          "Paystack is still confirming this payment. Cancel renewal appears on the dashboard when it is done. If it does not show within 10 minutes, contact support.",
      },
      { status: 409 },
    );
  }

  const res = await paystack("/subscription/disable", {
    method: "POST",
    body: JSON.stringify({ code, token }),
  });

  if (!res.ok) {
    console.error("[paystack cancel]", res.message);
    return NextResponse.json(
      {
        error: "cancel-failed",
        message:
          res.message || "Paystack could not stop the renewal. Please try again.",
      },
      { status: 502 },
    );
  }

  await stopRenewal(user.id);
  return NextResponse.json({ ok: true, endsAt: user.period_ends_at });
}
