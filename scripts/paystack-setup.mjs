/**
 * Creates the three Naira subscription plans in Paystack and writes their plan
 * codes into .env.
 *
 * Run: node scripts/paystack-setup.mjs
 *
 * Amounts are in kobo (₦1 = 100 kobo). An existing plan with the same name,
 * amount and interval is reused, so running twice does not make duplicates.
 * Paystack plans are created in the mode of the key: a test key makes test
 * plans that take test cards.
 */
import { readFileSync, writeFileSync } from "node:fs";

const PLANS = [
  { id: "daily", name: "Sotto Starter — daily", key: "PAYSTACK_PLAN_DAILY", amount: 2500, interval: "daily", label: "₦2,500 per day" },
  { id: "weekly", name: "Sotto Professional — weekly", key: "PAYSTACK_PLAN_WEEKLY", amount: 7000, interval: "weekly", label: "₦7,000 per week" },
  { id: "monthly", name: "Sotto Premium — monthly", key: "PAYSTACK_PLAN_MONTHLY", amount: 15000, interval: "monthly", label: "₦15,000 per month" },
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
const key = process.env.PAYSTACK_SECRET_KEY || env.PAYSTACK_SECRET_KEY || "";

if (!key) {
  console.error(
    "No Paystack key. Put your secret key in .env as PAYSTACK_SECRET_KEY=sk_test_... (or sk_live_...) and run again.",
  );
  process.exit(1);
}
if (!key.startsWith("sk_")) {
  console.error("PAYSTACK_SECRET_KEY does not look like a secret key (it should start with sk_test_ or sk_live_).");
  process.exit(1);
}

const mode = key.startsWith("sk_live") ? "live" : "test";
const headers = { authorization: `Bearer ${key}`, "content-type": "application/json" };

async function api(path, init = {}) {
  const res = await fetch(`https://api.paystack.co${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers || {}) },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.status === false) {
    throw new Error(json?.message || `${res.status} ${res.statusText}`);
  }
  return json.data;
}

const list = await api("/plan?perPage=100");
const existing = Array.isArray(list) ? list : list?.data ?? [];

const results = [];
const problems = [];

for (const plan of PLANS) {
  try {
    const found = existing.find(
      (p) =>
        p.name === plan.name &&
        Number(p.amount) === plan.amount * 100 &&
        String(p.interval).toLowerCase() === plan.interval,
    );
    if (found) {
      console.log(`${plan.id}: reusing plan ${found.plan_code} (${plan.label}, ${mode} mode)`);
      results.push({ ...plan, code: found.plan_code });
      continue;
    }
    const created = await api("/plan", {
      method: "POST",
      body: JSON.stringify({
        name: plan.name,
        amount: plan.amount * 100,
        interval: plan.interval,
        description: plan.label,
        currency: "NGN",
        send_invoices: true,
        send_sms: false,
      }),
    });
    console.log(`${plan.id}: created plan ${created.plan_code} (${plan.label}, ${mode} mode)`);
    results.push({ ...plan, code: created.plan_code });
  } catch (err) {
    problems.push(`${plan.id}: ${err.message}`);
  }
}

if (results.length) {
  let next = raw;
  for (const r of results) next = setEnvValue(next, r.key, r.code);
  writeFileSync(".env", next, "utf8");
  console.log("\n.env updated:");
  for (const r of results) console.log(`  ${r.key}=${r.code}`);
}

if (problems.length) {
  console.log("\nNot created:");
  for (const p of problems) console.log(`  ${p}`);
  process.exit(2);
}

console.log("\nNext:");
console.log("  1. Add PAYSTACK_SECRET_KEY and the three PAYSTACK_PLAN_* values to Sites → Secrets (production).");
console.log("  2. In Paystack → Settings → API Keys & Webhooks, set the webhook URL to");
console.log("     https://sotto-ymtx2f.freebuff.site/api/billing/paystack");
console.log("     and tick: charge.success, subscription.disable, subscription.not_renew, invoice.payment_failed");
