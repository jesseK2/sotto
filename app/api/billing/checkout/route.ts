import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { userFromRequest } from "@/lib/auth";
import { CREDIT_PACKS, PAID_PLANS } from "@/lib/plans";
import { getCurrency } from "@/lib/currency";
import { polar } from "@/lib/polar";

/**
 * Naira payments go through Paystack from a Nigerian business.
 * Dollar payments for buyers outside Nigeria go through Polar, a merchant of
 * record: Polar takes the card payment and pays out to the seller, so no
 * Stripe account is needed. Every plan and pack is a product in Polar; its id
 * lives in .env (run `node scripts/polar-setup.mjs` to create them).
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

async function polarCheckout(input: {
  productId: string;
  userId: string;
  successUrl: string;
  metadata: Record<string, string>;
}) {
  const res = await polar("/checkouts/", {
    method: "POST",
    body: {
      products: [input.productId],
      external_customer_id: input.userId,
      success_url: input.successUrl,
      metadata: input.metadata,
    },
  });
  if (!res.ok) {
    console.error("[polar] checkout", res.json?.detail || res.json?.error || res.status);
    return {
      error:
        (typeof res.json?.detail === "string" && res.json.detail) ||
        "Polar rejected the request. Please try again.",
    };
  }
  const url = res.json?.url as string | undefined;
  if (!url) return { error: "Polar did not return a checkout link." };
  return { url };
}

const NO_PAYSTACK =
  "Naira payments need PAYSTACK_SECRET_KEY on the server. Add it in Sites → Secrets, then try again.";
const NO_POLAR =
  "Dollar payments need POLAR_ACCESS_TOKEN and the POLAR_PRODUCT_* ids on the server. Run node scripts/polar-setup.mjs, add them in Sites → Secrets, then try again.";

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
  const polarToken = process.env.POLAR_ACCESS_TOKEN;

  // Credit pack (one-off minutes top-up).
  const pack = body.pack
    ? CREDIT_PACKS.find((p) => p.id === body.pack)
    : undefined;
  if (body.pack && !pack) {
    return NextResponse.json({ error: "Unknown pack." }, { status: 400 });
  }

  if (pack) {
    if (currency === "NGN") {
      if (!paystackKey) {
        return NextResponse.json(
          { error: "billing-not-configured", message: NO_PAYSTACK },
          { status: 503 },
        );
      }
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

    const productId = envValue(pack.polarEnv);
    if (!polarToken || !productId) {
      return NextResponse.json(
        {
          error: "billing-not-configured",
          message:
            "Dollar payments need POLAR_ACCESS_TOKEN and " +
            pack.polarEnv.join(" (or ") +
            ". Run node scripts/polar-setup.mjs, add them in Sites → Secrets, then try again.",
        },
        { status: 503 },
      );
    }
    const out = await polarCheckout({
      productId,
      userId: user.id,
      successUrl: `${origin}/dashboard?toppedup=1`,
      metadata: {
        userId: user.id,
        pack: pack.id,
        minutes: String(pack.minutes),
      },
    });
    if (out.error) return NextResponse.json({ error: out.error }, { status: 502 });
    return NextResponse.json({ url: out.url });
  }

  const target = PAID_PLANS.find((p) => p.id === body.plan);
  if (!target) {
    return NextResponse.json({ error: "Unknown plan." }, { status: 400 });
  }

  if (currency === "NGN") {
    if (!paystackKey) {
      return NextResponse.json(
        { error: "billing-not-configured", message: NO_PAYSTACK },
        { status: 503 },
      );
    }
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

  const productId = envValue(target.polarEnv);
  if (!polarToken || !productId) {
    return NextResponse.json(
      {
        error: "billing-not-configured",
        message:
          "Dollar payments need POLAR_ACCESS_TOKEN and " +
          target.polarEnv.join(" (or ") +
          ". Run node scripts/polar-setup.mjs, add them in Sites → Secrets, then try again.",
      },
      { status: 503 },
    );
  }
  const out = await polarCheckout({
    productId,
    userId: user.id,
    successUrl: `${origin}/dashboard?upgraded=1&plan=${target.id}`,
    metadata: { userId: user.id, plan: target.id },
  });
  if (out.error) return NextResponse.json({ error: out.error }, { status: 502 });
  return NextResponse.json({ url: out.url });
}
