import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { userFromRequest } from "@/lib/auth";
import { PAID_PLANS, CREDIT_PACKS } from "@/lib/plans";

/**
 * Payments go through Paystack when PAYSTACK_SECRET_KEY is set, because
 * Paystack takes Naira from a Nigerian business (Stripe does not open accounts
 * in Nigeria). Stripe stays as a fallback for accounts outside Nigeria.
 */
async function paystack(path: string, body: unknown) {
  const res = await fetch(`https://api.paystack.co${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || json?.status === false) {
    console.error("[paystack]", json?.message);
    throw new Error(json?.message || "Paystack rejected the request.");
  }
  return json.data;
}

function envValue(names: string[]): string | undefined {
  return names.map((name) => process.env[name]).find((value) => !!value);
}

export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    plan?: string;
    pack?: string;
  };

  const origin = req.nextUrl.origin;
  const paystackKey = process.env.PAYSTACK_SECRET_KEY;

  // Credit pack (one-off minutes top-up).
  const pack = body.pack
    ? CREDIT_PACKS.find((p) => p.id === body.pack)
    : undefined;
  if (body.pack && !pack) {
    return NextResponse.json({ error: "Unknown pack." }, { status: 400 });
  }

  if (pack) {
    if (paystackKey) {
      try {
        const data = await paystack("/transaction/initialize", {
          email: user.email,
          amount: pack.priceNgn * 100,
          callback_url: `${origin}/dashboard?toppedup=1`,
          metadata: {
            userId: user.id,
            pack: pack.id,
            minutes: pack.minutes,
          },
        });
        return NextResponse.json({ url: data.authorization_url });
      } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 502 });
      }
    }

    const key = process.env.STRIPE_SECRET_KEY;
    const priceId = envValue(pack.stripeEnv);
    if (!key || !priceId) {
      return NextResponse.json(
        {
          error: "billing-not-configured",
          message:
            "Add PAYSTACK_SECRET_KEY (Naira) or STRIPE_SECRET_KEY and " +
            pack.stripeEnv.join(" (or ") +
            " to .env to take payments.",
        },
        { status: 503 },
      );
    }
    const form = new URLSearchParams({
      mode: "payment",
      "line_items[0][price]": priceId,
      "line_items[0][quantity]": "1",
      success_url: `${origin}/dashboard?toppedup=1`,
      cancel_url: `${origin}/pricing?cancelled=1`,
      client_reference_id: user.id,
      customer_email: user.email,
      "metadata[userId]": user.id,
      "metadata[pack]": pack.id,
      "metadata[minutes]": String(pack.minutes),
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

  const target = PAID_PLANS.find((p) => p.id === body.plan);
  if (!target) {
    return NextResponse.json({ error: "Unknown plan." }, { status: 400 });
  }

  if (paystackKey) {
    const planCode = envValue(target.paystackEnv);
    if (!planCode) {
      return NextResponse.json(
        {
          error: "billing-not-configured",
          message:
            "Add " +
            target.paystackEnv.join(" (or ") +
            " to .env. Run `node scripts/paystack-setup.mjs` to create the plans.",
        },
        { status: 503 },
      );
    }
    try {
      const data = await paystack("/transaction/initialize", {
        email: user.email,
        amount: target.priceNgn * 100,
        plan: planCode,
        callback_url: `${origin}/dashboard?upgraded=1&plan=${target.id}`,
        metadata: { userId: user.id, plan: target.id },
      });
      return NextResponse.json({ url: data.authorization_url });
    } catch (err: any) {
      return NextResponse.json({ error: err.message }, { status: 502 });
    }
  }

  const key = process.env.STRIPE_SECRET_KEY;
  const priceId = envValue(target.stripeEnv);

  if (!key || !priceId) {
    return NextResponse.json(
      {
        error: "billing-not-configured",
        message:
          "Add PAYSTACK_SECRET_KEY (Naira) or STRIPE_SECRET_KEY and " +
          target.stripeEnv.join(" (or ") +
          " to .env to take payments.",
      },
      { status: 503 },
    );
  }

  const form = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/dashboard?upgraded=1&plan=${target.id}`,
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
