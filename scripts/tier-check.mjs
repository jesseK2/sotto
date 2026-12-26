#!/usr/bin/env node
/**
 * Checks that each paid plan really gets its own call limit and mock access,
 * by flipping a throwaway local account between plans in data/app.db.
 *
 *   node scripts/tier-check.mjs        # needs the built app on :4310
 *
 * Local only: it writes to data/app.db.
 */
import { DatabaseSync } from "node:sqlite";

const BASE = process.env.BASE || "http://127.0.0.1:4310";
const email = `tier+${Date.now().toString(36)}@example.com`;
const password = "tier-check-password";

let passed = 0;
const failed = [];

function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed.push(`${name} — ${detail}`);
    console.log(`  FAIL ${name} — ${detail}`);
  }
}

const cookies = new Map();
async function call(path, init = {}) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(cookies.size
        ? { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") }
        : {}),
      ...(init.headers || {}),
    },
    redirect: "manual",
  });
  for (const raw of res.headers.getSetCookie?.() ?? []) {
    const [pair] = raw.split(";");
    const at = pair.indexOf("=");
    cookies.set(pair.slice(0, at), pair.slice(at + 1));
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

const db = new DatabaseSync("data/app.db");

function setPlan(userId, plan) {
  const days = plan === "daily" ? 1 : plan === "weekly" ? 7 : 30;
  db.prepare(
    "UPDATE users SET plan = ?, period_seconds_used = 0, period_ends_at = ? WHERE id = ?",
  ).run(plan, plan === "free" ? null : Date.now() + days * 86400_000, userId);
}

async function main() {
  const signup = await call("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (signup.status !== 200) {
    console.error("signup failed", signup.status, signup.text.slice(0, 200));
    process.exit(1);
  }
  const row = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  const userId = row.id;

  for (const [plan, minutes, canMock] of [
    ["daily", 20, false],
    ["weekly", 30, true],
    ["monthly", 40, true],
  ]) {
    setPlan(userId, plan);
    const me = await call("/api/me");
    const b = me.json?.budget;
    check(`${plan}: plan reported`, b?.plan === plan, String(b?.plan));
    check(
      `${plan}: call limit is ${minutes} minutes`,
      b?.sessionLimitSeconds === minutes * 60,
      String(b?.sessionLimitSeconds),
    );
    check(`${plan}: mock access is ${canMock}`, b?.canMock === canMock, String(b?.canMock));

    const mock = await call("/api/session", {
      method: "POST",
      body: JSON.stringify({ title: "Tier mock", mode: "mock" }),
    });
    check(
      `${plan}: mock session ${canMock ? "allowed" : "refused"}`,
      canMock ? mock.status === 200 : mock.status === 403,
      `got ${mock.status} ${mock.text.slice(0, 80)}`,
    );
  }

  setPlan(userId, "free");
  db.close();
  console.log(`\n${passed} passed, ${failed.length} failed`);
  if (failed.length) {
    for (const f of failed) console.log(` - ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
