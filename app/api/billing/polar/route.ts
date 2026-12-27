import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  getUser,
  grantExtraSeconds,
  rememberStripeEvent,
  resumeRenewal,
  setPlan,
  stopRenewal,
  userByStripeCustomer,
} from "@/lib/db";
import { PAID_PLANS, type PlanId } from "@/lib/plans";
import { planFromProductId } from "@/lib/polar";

/**
 * Polar webhook for dollar payments:
 * https://polar.sh/dashboard -> Settings -> Webhooks
 * URL: https://<your-site>/api/billing/polar
 * Events: order.paid, subscription.created, subscription.active,
 * subscription.updated, subscription.canceled, subscription.revoked,
 * subscription.uncanceled, subscription.cycled, subscription.past_due.
 *
 * Signature: Standard Webhooks (headers webhook-id, webhook-timestamp,
 * webhook-signature = "v1,<base64 HMAC-SHA256 of id.timestamp.body>").
 * Older Polar secrets used the raw secret string as the HMAC key; both are
 * accepted here. The webhook-id is the event id and is stored for dedupe.
 */

function same(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

function verify(raw: string, headers: Headers, secret: string): boolean {
  const id = headers.get("webhook-id") || "";
  const timestamp = headers.get("webhook-timestamp") || "";
  const sigHeader = headers.get("webhook-signature") || "";
  if (!id || !timestamp || !sigHeader) return false;
  // Ignore events older than five minutes.
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;

  const content = `${id}.${timestamp}.${raw}`;
  const keys: Buffer[] = [];
  if (secret.startsWith("whsec_")) {
    keys.push(Buffer.from(secret.slice("whsec_".length), "base64"));
  }
  keys.push(Buffer.from(secret, "utf8"));

  const signatures = sigHeader
    .split(" ")
    .map((part) => part.split(","))
    .filter((parts) => parts[0] === "v1" && parts.length > 1)
    .map((parts) => parts.slice(1).join(","));

  for (const key of keys) {
    const expected = createHmac("sha256", key).update(content).digest("base64");
    const want = Buffer.from(expected);
    for (const sig of signatures) {
      if (same(want, Buffer.from(sig))) return true;
    }
  }
  return false;
}

function isPaidPlan(value: unknown): value is PlanId {
  return typeof value === "string" && PAID_PLANS.some((p) => p.id === value);
}

export async function POST(req: NextRequest) {
  const secret = process.env.POLAR_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "POLAR_WEBHOOK_SECRET is not set." },
      { status: 503 },
    );
  }

  // The signature covers the exact bytes Polar sent, so read text first.
  const raw = await req.text();
  if (!verify(raw, req.headers, secret)) {
    return NextResponse.json({ error: "Bad signature." }, { status: 400 });
  }

  const eventId = req.headers.get("webhook-id") || "";
  if (eventId && !(await rememberStripeEvent(`polar:${eventId}`))) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  let event: any = {};
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Bad JSON." }, { status: 400 });
  }

  const type = String(event?.type || "");
  const data: any = event?.data ?? {};

  try {
    // One-off payment: a minute pack, or the first charge of a subscription.
    if (type === "order.paid") {
      const md = data.metadata ?? {};
      const userId =
        (typeof md.userId === "string" ? md.userId : undefined) ||
        (typeof data.customer?.external_id === "string"
          ? data.customer.external_id
          : undefined);
      if (userId && (await getUser(userId))) {
        if (md.pack) {
          const minutes = Number(md.minutes || 0);
          if (minutes > 0) await grantExtraSeconds(userId, minutes * 60);
        } else if (isPaidPlan(md.plan)) {
          const subId =
            (typeof data.subscription?.id === "string"
              ? data.subscription.id
              : undefined) ||
            (typeof data.subscription_id === "string"
              ? data.subscription_id
              : undefined);
          await setPlan(userId, md.plan, {
            stripeCustomerId:
              typeof data.customer?.id === "string"
                ? data.customer.id
                : data.customer_id,
            stripeSubscriptionId: subId,
          });
        }
      }
      return NextResponse.json({ received: true });
    }

    if (type.startsWith("subscription.")) {
      const sub = data;
      const md = sub.metadata ?? {};
      const customerId: string | undefined =
        (typeof sub.customer?.id === "string" ? sub.customer.id : undefined) ||
        (typeof sub.customer_id === "string" ? sub.customer_id : undefined);
      const user =
        (typeof md.userId === "string" ? await getUser(md.userId) : undefined) ||
        (typeof sub.customer?.external_id === "string"
          ? await getUser(sub.customer.external_id)
          : undefined) ||
        (customerId ? await userByStripeCustomer(customerId) : undefined);

      if (!user) {
        console.warn(`[polar] ${type}: no user matched`, customerId);
        return NextResponse.json({ received: true });
      }

      const plan =
        planFromProductId(typeof sub.product_id === "string" ? sub.product_id : undefined) ??
        (isPaidPlan(md.plan) ? md.plan : undefined);
      const ids = {
        stripeCustomerId: customerId,
        stripeSubscriptionId: typeof sub.id === "string" ? sub.id : undefined,
      };
      const status = String(sub.status || "");
      const cancelAtEnd = sub.cancel_at_period_end === true;

      if (
        type === "subscription.created" ||
        type === "subscription.active" ||
        type === "subscription.cycled"
      ) {
        if (plan) {
          await setPlan(user.id, plan, ids);
        } else {
          console.warn(`[polar] ${type}: no plan matched product ${sub.product_id}`);
        }
        if (cancelAtEnd) await stopRenewal(user.id);
      } else if (type === "subscription.uncanceled") {
        if (plan && user.plan !== plan) await setPlan(user.id, plan, ids);
        await resumeRenewal(user.id);
      } else if (type === "subscription.updated") {
        if (status === "revoked" || status === "unpaid") {
          await setPlan(user.id, "free", ids);
        } else if (status === "canceled" || status === "past_due") {
          await stopRenewal(user.id);
        } else if (plan && user.plan !== plan) {
          await setPlan(user.id, plan, ids);
        } else if (!cancelAtEnd && user.renewal_stopped) {
          await resumeRenewal(user.id);
        }
        if (cancelAtEnd) await stopRenewal(user.id);
      } else if (
        type === "subscription.canceled" ||
        type === "subscription.past_due"
      ) {
        // Keep what was paid for; the plan ends on its period end.
        await stopRenewal(user.id);
      } else if (type === "subscription.revoked") {
        await setPlan(user.id, "free", ids);
      }
      return NextResponse.json({ received: true });
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("[polar webhook]", err);
    return NextResponse.json({ error: "handler failed" }, { status: 500 });
  }
}

/** Polar only sends POST; this check makes a setup mistake easy to see. */
export async function GET() {
  return NextResponse.json({
    ok: Boolean(process.env.POLAR_ACCESS_TOKEN),
    webhook: Boolean(process.env.POLAR_WEBHOOK_SECRET),
    products: Object.fromEntries(
      PAID_PLANS.map((p) => [
        p.id,
        p.polarEnv.map((name) => process.env[name]).find(Boolean) ?? null,
      ]),
    ),
  });
}
