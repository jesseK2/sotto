import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { userFromRequest } from "@/lib/auth";
import { CREDIT_PACKS, PAID_PLANS } from "@/lib/plans";
import { getCurrency } from "@/lib/currency";

/**
 * Naira payments go through Paystack from a Nigerian business (Stripe does not
 * open accounts in Nigeria). Dollar payments for buyers outside Nigeria go
 * through Stripe Checkout, with the price set here in code so only
 * STRIPE_SECRET_KEY is needed. For Naira, Stripe stays as a fallback when
 * PAYSTACK_SECRET_KEY is not set.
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

async function stripeCheckout(key: string, form: URLSearchParams) {
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("[stripe]", json?.error?.message);
    return { error: json?.error?.message || "Stripe rejected the request." };
  }
  return { url: json.url as string };
}

/** A price written on the checkout session itself, so no Stripe product is needed. */
function inlinePrice(
  form: URLSearchParams,
  opts: {
    currency: string;
    /** Smallest unit: cents for USD. */
    unitAmount: number;
    name: string;
    interval?: "day" | "week" | "month";
  },
) {
  form.set("line_items[0][price_data][currency]", opts.currency);
  form.set("line_items[0][price_data][unit_amount]", String(opts.unitAmount));
  form.set("line_items[0][price_data][product_data][name]", opts.name);
  if (opts.interval) {
    form.set("line_items[0][price_data][recurring][interval]", opts.interval);
  }
  form.set("line_items[0][quantity]", "1");
}

const NO_STRIPE =
  "Dollar payments need STRIPE_SECRET_KEY on the server. Add it in Sites → Secrets, then try again.";

export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    plan?: string;
    pack?: string;
  };

  const origin = req.nextUrl.origin;
  // The currency follows the visitor's country (IP), the same as the prices
  // on the page. The browser cannot pick the other one.
  const currency = await getCurrency();
  const paystackKey = process.env.PAYSTACK_SECRET_KEY;
  const stripeKey = process.env.STRIPE_SECRET_KEY;

  // Credit pack (one-off minutes top-up).
  const pack = body.pack
    ? CREDIT_PACKS.find((p) => p.id === body.pack)
    : undefined;
  if (body.pack && !pack) {
    return NextResponse.json({ error: "Unknown pack." }, { status: 400 });
  }

  if (pack) {
    if (currency === "NGN" && paystackKey) {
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

    if (!stripeKey) {
      return NextResponse.json(
        currency === "USD"
          ? { error: "billing-not-configured", message: NO_STRIPE }
          : {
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
      success_url: `${origin}/dashboard?toppedup=1`,
      cancel_url: `${origin}/pricing?cancelled=1`,
      client_reference_id: user.id,
      customer_email: user.email,
      "metadata[userId]": user.id,
      "metadata[pack]": pack.id,
      "metadata[minutes]": String(pack.minutes),
    });

    if (currency === "USD") {
      inlinePrice(form, {
        currency: "usd",
        unitAmount: Math.round(pack.priceUsd * 100),
        name: `Sotto ${pack.name} top-up`,
      });
    } else {
      const priceId = envValue(pack.stripeEnv);
      if (!priceId) {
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
      form.set("line_items[0][price]", priceId);
      form.set("line_items[0][quantity]", "1");
    }

    const out = await stripeCheckout(stripeKey, form);
    if (out.error) return NextResponse.json({ error: out.error }, { status: 502 });
    return NextResponse.json({ url: out.url });
  }

  const target = PAID_PLANS.find((p) => p.id === body.plan);
  if (!target) {
    return NextResponse.json({ error: "Unknown plan." }, { status: 400 });
  }

  if (currency === "NGN" && paystackKey) {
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

  if (!stripeKey) {
    return NextResponse.json(
      currency === "USD"
        ? { error: "billing-not-configured", message: NO_STRIPE }
        : {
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

  if (currency === "USD") {
    const priceId = envValue(target.stripeUsdEnv);
    if (priceId) {
      form.set("line_items[0][price]", priceId);
      form.set("line_items[0][quantity]", "1");
    } else {
      inlinePrice(form, {
        currency: "usd",
        unitAmount: Math.round(target.priceUsd * 100),
        name: `Sotto ${target.name}`,
        interval: target.period as "day" | "week" | "month",
      });
    }
  } else {
    const priceId = envValue(target.stripeEnv);
    if (!priceId) {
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
    form.set("line_items[0][price]", priceId);
    form.set("line_items[0][quantity]", "1");
  }

  const out = await stripeCheckout(stripeKey, form);
  if (out.error) return NextResponse.json({ error: out.error }, { status: 502 });
  return NextResponse.json({ url: out.url });
}
