/**
 * Creates the three USD prices in Stripe and writes their ids into .env.
 * Run: node scripts/stripe-setup.mjs           (test mode key only)
 *      node scripts/stripe-setup.mjs --live    (live key)
 *
 * These are the prices for buyers outside Nigeria: Starter $6/day,
 * Professional $14.50/week, Premium $30/month. They are optional: when the
 * env ids are empty, checkout writes the price on the session itself from
 * lib/plans.ts. Naira prices go through Paystack (scripts/paystack-setup.mjs).
 *
 * Each plan gets one product (reused if a product with the same
 * metadata.sottoPlan exists) and one recurring price in USD.
 * Prices are never edited: an existing price id with a different amount makes
 * the script stop, because Stripe prices are immutable. Make a new price
 * instead and put its id in .env.
 */
import { readFileSync, writeFileSync } from "node:fs";

const PLANS = [
  { id: "daily", name: "Sotto Starter", key: "STRIPE_PRICE_DAILY_USD", amount: 600, interval: "day", label: "$6 per day" },
  { id: "weekly", name: "Sotto Professional", key: "STRIPE_PRICE_WEEKLY_USD", amount: 1450, interval: "week", label: "$14.50 per week" },
  { id: "monthly", name: "Sotto Premium", key: "STRIPE_PRICE_MONTHLY_USD", amount: 3000, interval: "month", label: "$30 per month" },
];

function readEnv() {
  const env = {};
  let raw = "";
  try {
    raw = readFileSync(".env", "utf8");
  } catch {
    raw = "";
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[trimmed.slice(0, eq).trim()] = value;
  }
  return { env, raw };
}

function setEnvValue(raw, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, "m");
  if (re.test(raw)) return raw.replace(re, line);
  return raw.replace(/\n*$/, "\n") + line + "\n";
}

const { env, raw } = readEnv();
const key = process.env.STRIPE_SECRET_KEY || env.STRIPE_SECRET_KEY || "";
const live = process.argv.includes("--live");

if (!key) {
  console.error("No Stripe key. Put your secret key in .env as STRIPE_SECRET_KEY=sk_test_... and run again.");
  process.exit(1);
}
if (key.startsWith("sk_live") && !live) {
  console.error("That is a live key. Re-run with --live if you really mean to create live prices.");
  process.exit(1);
}
if (!key.startsWith("sk_")) {
  console.error("STRIPE_SECRET_KEY does not look like a secret key (it should start with sk_test_ or sk_live_).");
  process.exit(1);
}

const auth = { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" };

async function stripe(path, form) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: form ? "POST" : "GET",
    headers: auth,
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  const json = await res.json();
  if (!res.ok) {
    const message = json?.error?.message || `${res.status} ${res.statusText}`;
    throw new Error(message);
  }
  return json;
}

async function findProduct(planId) {
  const found = await stripe(`products/search?query=${encodeURIComponent(`metadata['sottoPlan']:'${planId}'`)}`);
  return found.data?.[0];
}

async function findPrice(productId, amount, interval) {
  const list = await stripe(`prices?product=${productId}&active=true&limit=100`);
  return (list.data || []).find(
    (p) => p.currency === "usd" && p.unit_amount === amount && p.recurring?.interval === interval,
  );
}

const results = [];
const problems = [];

for (const plan of PLANS) {
  try {
    let product = await findProduct(plan.id);
    if (!product) {
      product = await stripe("products", {
        name: plan.name,
        description: plan.label,
        "metadata[sottoPlan]": plan.id,
      });
      console.log(`${plan.id}: created product ${product.id}`);
    } else {
      console.log(`${plan.id}: product ${product.id} already exists`);
    }

    let price = await findPrice(product.id, plan.amount, plan.interval);
    if (price) {
      console.log(`${plan.id}: price ${price.id} already exists (${plan.label}, USD)`);
    } else {
      price = await stripe("prices", {
        product: product.id,
        currency: "usd",
        unit_amount: String(plan.amount),
        "recurring[interval]": plan.interval,
        "metadata[sottoPlan]": plan.id,
      });
      console.log(`${plan.id}: created price ${price.id} (${plan.label}, USD)`);
    }
    results.push({ ...plan, priceId: price.id });
  } catch (err) {
    problems.push(`${plan.id}: ${err.message}`);
  }
}

if (results.length) {
  let next = raw;
  for (const r of results) next = setEnvValue(next, r.key, r.priceId);
  writeFileSync(".env", next, "utf8");
  console.log("\n.env updated:");
  for (const r of results) console.log(`  ${r.key}=${r.priceId}`);
}

if (problems.length) {
  console.log("\nNot created:");
  for (const p of problems) console.log(`  ${p}`);
  process.exit(2);
}

console.log("\nNext: add these names to Sites → Secrets for production and preview:");
console.log("  STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_DAILY_USD, STRIPE_PRICE_WEEKLY_USD, STRIPE_PRICE_MONTHLY_USD");
console.log("Then set the Stripe webhook to https://sotto-ymtx2f.freebuff.site/api/billing/webhook");
