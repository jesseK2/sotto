import { PAID_PLANS, type PlanId } from "./plans";

/**
 * Polar is the merchant of record for US-dollar payments: Polar takes the
 * card payment and pays the seller out, so the seller does not need a Stripe
 * account. Docs: https://polar.sh/docs/api-reference
 *
 * All calls need POLAR_ACCESS_TOKEN (an organization access token). The
 * product ids for the plans and packs live in .env (scripts/polar-setup.mjs).
 */

export function polarBase(): string {
  return (process.env.POLAR_API_BASE || "https://api.polar.sh/v1").replace(/\/+$/, "");
}

export async function polar(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ ok: boolean; status: number; json: any }> {
  const res = await fetch(`${polarBase()}${path}`, {
    method: init.method || "GET",
    headers: {
      authorization: `Bearer ${process.env.POLAR_ACCESS_TOKEN}`,
      "content-type": "application/json",
      "Polar-Version": "2026-10",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const json: any = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

/** The plan a Polar product id belongs to, from the POLAR_PRODUCT_* env ids. */
export function planFromProductId(
  productId: string | undefined | null,
): PlanId | undefined {
  if (!productId) return undefined;
  for (const plan of PAID_PLANS) {
    if (plan.polarEnv.some((name) => process.env[name] === productId)) {
      return plan.id;
    }
  }
  return undefined;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Polar customer and subscription ids are UUIDs. */
export function isPolarId(value: string | undefined | null): boolean {
  return !!value && UUID_RE.test(value);
}
