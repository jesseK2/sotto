import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  rememberStripeEvent,
  setPlan,
  stopRenewal,
  userByStripeCustomer,
  getUser,
  grantExtraSeconds,
} from "@/lib/db";
import { PAID_PLANS, type PlanId } from "@/lib/plans";

function verify(payload: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(
    header.split(",").map((kv) => kv.split("=") as [string, string]),
  );
  const timestamp = parts["t"];
  const signature = parts["v1"];
  if (!timestamp || !signature) return false;
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isPaidPlan(value: unknown): value is PlanId {
  return typeof value === "string" && PAID_PLANS.some((p) => p.id === value);
}

/**
 * The price ID is the source of truth for what was bought. Nicknames and
 * product names are free text someone can rename in the Stripe dashboard, so
 * matching on them silently downgrades Max customers to Pro.
 */
function planFromPriceId(priceId: string | undefined): PlanId | undefined {
  if (!priceId) return undefined;
  for (const plan of PAID_PLANS) {
    if (plan.stripeEnv.some((name) => process.env[name] === priceId)) {
      return plan.id;
    }
  }
  return undefined;
}

export async function POST(req: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const raw = await req.text();

  if (!secret) {
    return NextResponse.json(
      { error: "STRIPE_WEBHOOK_SECRET is not set." },
      { status: 503 },
    );
  }
  const header = req.headers.get("stripe-signature") || "";
  if (!verify(raw, header, secret)) {
    return NextResponse.json({ error: "Bad signature." }, { status: 400 });
  }

  const event = JSON.parse(raw);
  if (!(await rememberStripeEvent(event.id))) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  const obj = event.data?.object ?? {};

  try {
    if (event.type === "checkout.session.completed") {
      const userId = obj.metadata?.userId || obj.client_reference_id;
      const plan = obj.metadata?.plan;
      const pack = obj.metadata?.pack;
      if (userId && (await getUser(userId))) {
        if (pack) {
          const minutes = Number(obj.metadata?.minutes || 0);
          if (minutes > 0) {
            await grantExtraSeconds(userId, minutes * 60);
          }
        } else if (isPaidPlan(plan)) {
          await setPlan(userId, plan, {
            stripeCustomerId: obj.customer,
            stripeSubscriptionId: obj.subscription,
          });
        } else {
          console.warn(
            "[stripe] checkout completed without a plan or pack in metadata; keeping existing plan",
          );
        }
      }
    }

    if (
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      const user =
        (await userByStripeCustomer(obj.customer)) ||
        (obj.metadata?.userId ? await getUser(obj.metadata.userId) : undefined);
      if (user) {
        const active = ["active", "trialing"].includes(obj.status);
        if (!active) {
          await setPlan(user.id, "free", {
            stripeCustomerId: obj.customer,
            stripeSubscriptionId: obj.id,
          });
        } else if (obj.cancel_at_period_end === true) {
          // The customer stopped renewal in Stripe: keep the paid period.
          await stopRenewal(user.id);
        } else {
          const priceId = obj.items?.data?.[0]?.price?.id;
          const plan =
            planFromPriceId(priceId) ??
            (isPaidPlan(obj.metadata?.plan) ? obj.metadata.plan : undefined);

          if (!plan) {
            // Better to leave the customer on their current plan than to guess
            // and hand a Max buyer a Pro allowance.
            console.warn(
              `[stripe] no plan matched price id "${priceId}"; check STRIPE_PRICE_DAILY / STRIPE_PRICE_WEEKLY / STRIPE_PRICE_MONTHLY`,
            );
          } else {
            await setPlan(user.id, plan, {
              stripeCustomerId: obj.customer,
              stripeSubscriptionId: obj.id,
            });
          }
        }
      }
    }
  } catch (err) {
    console.error("[stripe webhook]", err);
    return NextResponse.json({ error: "handler failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
