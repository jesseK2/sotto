/**
 * Creates the dollar products in Polar and writes their ids into .env.
 *
 * Run: node scripts/polar-setup.mjs            (live: api.polar.sh)
 *      node scripts/polar-setup.mjs --sandbox  (sandbox: sandbox-api.polar.sh)
 *
 * Needs POLAR_ACCESS_TOKEN in .env (an organization access token from Polar →
 * Settings → Access Tokens, with products read/write).
 *
 * Products (USD, cents):
 *   Subscriptions  Starter $6/day, Professional $14.50/week, Premium $30/month
 *   One-off packs  30 minutes $2, 60 minutes $4, 120 minutes $6
 *
 * An existing product with the same name is reused, so running twice does
 * not make duplicates. Product ids are written to:
 *   POLAR_PRODUCT_DAILY, POLAR_PRODUCT_WEEKLY, POLAR_PRODUCT_MONTHLY,
 *   POLAR_PRODUCT_PACK_30, POLAR_PRODUCT_PACK_60, POLAR_PRODUCT_PACK_120
 */
import { readFileSync, writeFileSync } from "node:fs";

const PRODUCTS = [
  { id: "daily", name: "Sotto Starter", key: "POLAR_PRODUCT_DAILY", amount: 600, interval: "day", label: "$6 per day" },
  { id: "weekly", name: "Sotto Professional", key: "POLAR_PRODUCT_WEEKLY", amount: 1450, interval: "week", label: "$14.50 per week" },
  { id: "monthly", name: "Sotto Premium", key: "POLAR_PRODUCT_MONTHLY", amount: 3000, interval: "month", label: "$30 per month" },
  { id: "pack30", name: "Sotto 30 minute top-up", key: "POLAR_PRODUCT_PACK_30", amount: 200, interval: null, label: "$2 one-off, 30 minutes" },
  { id: "pack60", name: "Sotto 60 minute top-up", key: "POLAR_PRODUCT_PACK_60", amount: 400, interval: null, label: "$4 one-off, 60 minutes" },
  { id: "pack120", name: "Sotto 120 minute top-up", key: "POLAR_PRODUCT_PACK_120", amount: 600, interval: null, label: "$6 one-off, 120 minutes" },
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
const token = process.env.POLAR_ACCESS_TOKEN || env.POLAR_ACCESS_TOKEN || "";
const sandbox = process.argv.includes("--sandbox");
const base =
  process.env.POLAR_API_BASE ||
  env.POLAR_API_BASE ||
  (sandbox ? "https://sandbox-api.polar.sh/v1" : "https://api.polar.sh/v1");

if (!token) {
  console.error(
    "No Polar token. Add POLAR_ACCESS_TOKEN=... to .env (Polar → Settings → Access Tokens, with products read and write) and run again.",
  );
  process.exit(1);
}

const headers = {
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
  "Polar-Version": "2026-10",
};

async function api(path, init = {}) {
  const res = await fetch(`${base}${path}`, { ...init, headers: { ...headers, ...(init.headers || {}) } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.detail || json?.error || `${res.status} ${res.statusText}`);
  }
  return json;
}

async function listProducts() {
  const all = [];
  for (let page = 1; page <= 20; page += 1) {
    const res = await api(`/products/?limit=100&page=${page}`);
    const items = res.items || [];
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

const existing = await listProducts();
const results = [];
const problems = [];

for (const product of PRODUCTS) {
  try {
    const found = existing.find(
      (p) => p.name === product.name && (p.recurring_interval ?? null) === product.interval,
    );
    if (found) {
      console.log(`${product.id}: reusing product ${found.id} (${product.label})`);
      results.push({ ...product, productId: found.id });
      continue;
    }
    const body = {
      name: product.name,
      description: product.label,
      prices: [{ amount_type: "fixed", price_amount: product.amount }],
      ...(product.interval
        ? { recurring_interval: product.interval, recurring_interval_count: 1 }
        : {}),
    };
    const created = await api("/products/", { method: "POST", body: JSON.stringify(body) });
    console.log(`${product.id}: created product ${created.id} (${product.label})`);
    results.push({ ...product, productId: created.id });
  } catch (err) {
    problems.push(`${product.id}: ${err.message}`);
  }
}

if (results.length) {
  let next = raw;
  for (const r of results) next = setEnvValue(next, r.key, r.productId);
  writeFileSync(".env", next, "utf8");
  console.log("\n.env updated:");
  for (const r of results) console.log(`  ${r.key}=${r.productId}`);
}

if (problems.length) {
  console.log("\nNot created:");
  for (const p of problems) console.log(`  ${p}`);
  process.exit(2);
}

const site = sandbox ? "https://sandbox-api.polar.sh" : "https://api.polar.sh";
console.log("\nNext:");
console.log(`  1. Add these to Sites → Secrets for production and preview (${site}):`);
console.log("     POLAR_ACCESS_TOKEN, POLAR_WEBHOOK_SECRET, POLAR_PRODUCT_DAILY, POLAR_PRODUCT_WEEKLY,");
console.log("     POLAR_PRODUCT_MONTHLY, POLAR_PRODUCT_PACK_30, POLAR_PRODUCT_PACK_60, POLAR_PRODUCT_PACK_120");
console.log("  2. In Polar → Settings → Webhooks, add the webhook URL");
console.log("     https://sotto-ymtx2f.freebuff.site/api/billing/polar");
console.log("     and select: order.paid, subscription.created, subscription.active, subscription.updated,");
console.log("     subscription.canceled, subscription.revoked, subscription.uncanceled, subscription.cycled, subscription.past_due");
console.log("     Copy the signing secret (whsec_...) into POLAR_WEBHOOK_SECRET.");
