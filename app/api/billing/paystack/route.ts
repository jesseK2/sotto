import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  getUser,
  getUserByEmail,
  grantExtraSeconds,
  rememberStripeEvent,
  saveBillingSubscription,
  setPlan,
  stopRenewal,
  userByStripeCustomer,
  userByStripeSubscription,
} from "@/lib/db";
import { PAID_PLANS, type PlanId } from "@/lib/plans";

/**
 * Paystack webhook: https://dashboard.paystack.com -> Settings -> API Keys &
 * Webhooks -> Webhook URL = https://<your-site>/api/billing/paystack
 * Events needed: charge.success, subscription.disable, subscription.not_renew,
 * invoice.payment_failed.
 *
 * Paystack signs with the secret key (header x-paystack-signature, HMAC-SHA512
 * of the raw body). Newer accounts can add a signing secret, which changes the
 * header to `Paystack-Signature: t=<unix>,v1=<key id>:<hmac>`. Both are
 * accepted here.
 */

function hmac(algorithm: "sha256" | "sha512", secret: string, payload: string) {
  return createHmac(algorithm, secret).update(payload).digest("hex");
}

function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function verifyLegacy(raw: string, header: string, secret: string): boolean {
  return sameHex(hmac("sha512", secret, raw), header.trim().toLowerCase());
}

function verifySigned(raw: string, header: string, secret: string): boolean {
  const parts = header.split(",").reduce<Record<string, string[]>>((acc, part) => {
    const [key, ...rest] = part.split("=");
    const value = rest.join("=");
    if (!key || !value) return acc;
    (acc[key.trim()] ??= []).push(value.trim());
    return acc;
  }, {});
  const timestamp = parts["t"]?.[0];
  if (!timestamp) return false;
  // Ignore events older than five minutes, so a captured request cannot be replayed.
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = hmac("sha512", secret, `${timestamp}.${raw}`);
  const signatures = (parts["v1"] ?? []).map((entry) => entry.split(":").pop() || "");
  return signatures.some((signature) => sameHex(expected, signature.toLowerCase()));
}

function isPaidPlan(value: unknown): value is PlanId {
  return typeof value === "string" && PAID_PLANS.some((p) => p.id === value);
}

function planFromPlanCode(code: string | undefined): PlanId | undefined {
  if (!code) return undefined;
  for (const plan of PAID_PLANS) {
    if (plan.paystackEnv.some((name) => process.env[name] === code)) {
      return plan.id;
    }
  }
  return undefined;
}

export async function POST(req: NextRequest) {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) {
    return NextResponse.json(
      { error: "PAYSTACK_SECRET_KEY is not set." },
      { status: 503 },
    );
  }

  // The signature covers the exact bytes Paystack sent, so read text first.
  const raw = await req.text();
  const signedHeader = req.headers.get("paystack-signature") || "";
  const legacyHeader = req.headers.get("x-paystack-signature") || "";
  const signingSecret = process.env.PAYSTACK_WEBHOOK_SECRET || key;

  const ok = signedHeader
    ? verifySigned(raw, signedHeader, signingSecret)
    : verifyLegacy(raw, legacyHeader, key);
  if (!ok) {
    return NextResponse.json({ error: "Bad signature." }, { status: 401 });
  }

  const event = JSON.parse(raw);
  if (!(await rememberStripeEvent(String(event?.data?.id ?? "") + ":" + event?.event))) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  const data: any = event?.data ?? {};

  try {
    if (event?.event === "charge.success") {
      const userId = data.metadata?.userId;
      const pack = data.metadata?.pack;
      if (userId && (await getUser(userId))) {
        // Some accounts carry the subscription id and email token on the
        // charge itself. Save them now so Cancel renewal never has to guess.
        const subscriptionId =
          typeof data.subscription_code === "string"
            ? data.subscription_code
            : undefined;
        const emailToken =
          typeof data.email_token === "string"
            ? data.email_token
            : typeof data.customer?.email_token === "string"
              ? data.customer.email_token
              : undefined;
        if (subscriptionId || emailToken) {
          await saveBillingSubscription(userId, { subscriptionId, emailToken });
        }
        if (pack) {
          const minutes = Number(data.metadata?.minutes || 0);
          if (minutes > 0) await grantExtraSeconds(userId, minutes * 60);
        } else if (isPaidPlan(data.metadata?.plan)) {
          await setPlan(userId, data.metadata.plan, {
            stripeCustomerId: data.customer?.customer_code,
          });
        } else {
          console.warn("[paystack] charge without plan or pack metadata");
        }
      }
      return NextResponse.json({ received: true });
    }

    if (event?.event === "subscription.create") {
      const email = data.customer?.email;
      const user =
        email || data.customer?.customer_code
          ? (await getUserByEmail(email)) ||
            (data.customer?.customer_code
              ? await userByStripeCustomer(data.customer.customer_code)
              : undefined)
          : undefined;
      if (user) {
        // subscription.create is the event that always carries both values.
        await saveBillingSubscription(user.id, {
          subscriptionId: data.subscription_code,
          emailToken: data.email_token,
        });
        // charge.success usually sets the plan; this covers a missed webhook.
        const plan = planFromPlanCode(data.plan?.plan_code);
        if (plan && user.plan === "free") {
          await setPlan(user.id, plan, {
            stripeCustomerId: data.customer?.customer_code,
            stripeSubscriptionId: data.subscription_code,
          });
        }
      }
      return NextResponse.json({ received: true });
    }

    if (
      event?.event === "subscription.disable" ||
      event?.event === "subscription.not_renew" ||
      event?.event === "invoice.payment_failed"
    ) {
      const email = data.customer?.email;
      const user =
        (data.subscription_code
          ? await userByStripeSubscription(data.subscription_code)
          : undefined) ||
        (data.customer?.customer_code
          ? await userByStripeCustomer(data.customer.customer_code)
          : undefined) ||
        (email ? await getUserByEmail(email) : undefined);
      if (user) {
        // Keep what was paid for; the plan ends on period_ends_at.
        await stopRenewal(user.id);
      } else {
        console.warn(`[paystack] ${event.event}: no user matched`, {
          email,
          customer: data.customer?.customer_code,
        });
      }
      return NextResponse.json({ received: true });
    }

    // subscription.create and invoice.update carry no plan change we need:
    // charge.success already set the plan for the new period.
    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("[paystack webhook]", err);
    return NextResponse.json({ error: "handler failed" }, { status: 500 });
  }
}

/** Paystack only sends POST; this check makes a setup mistake easy to see. */
export async function GET() {
  return NextResponse.json({
    ok: Boolean(process.env.PAYSTACK_SECRET_KEY),
    plans: Object.fromEntries(
      PAID_PLANS.map((p) => [
        p.id,
        p.paystackEnv.map((name) => process.env[name]).find(Boolean) ?? null,
      ]),
    ),
  });
}
