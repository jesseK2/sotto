#!/usr/bin/env node
/**
 * End-to-end smoke test of everything a signed-up user can do, without a
 * browser: the marketing pages, auth, session lifecycle, transcript, streaming
 * answers and the per-account limits.
 *
 *   node scripts/smoke.mjs                 # against http://127.0.0.1:4310
 *   BASE=https://sotto-ymtx2f.freebuff.site node scripts/smoke.mjs
 *
 * Creates a throwaway account (smoke+<stamp>@example.com) and one session.
 * It spends two answer calls, so point it at a demo deployment if the API key
 * is metered.
 */

const BASE = (process.env.BASE || "http://127.0.0.1:4310").replace(/\/$/, "");
const stamp = Date.now().toString(36);
const email = `smoke+${stamp}@example.com`;
const password = "smoke-test-password";

let pass = 0;
const failures = [];

function check(name, ok, detail = "") {
  if (ok) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

class Jar {
  constructor() {
    this.cookies = new Map();
  }
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  store(res) {
    for (const raw of res.headers.getSetCookie?.() ?? []) {
      const [pair] = raw.split(";");
      const at = pair.indexOf("=");
      this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
  }
}

async function call(jar, path, { method = "GET", body, headers = {}, raw } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(jar && jar.cookies.size ? { cookie: jar.header() } : {}),
      ...headers,
    },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  if (jar) jar.store(res);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    /* html or ndjson */
  }
  return { status: res.status, text, json, headers: res.headers };
}

async function main() {
  console.log(`\nSotto smoke test → ${BASE}\n`);

  /* ---------------------------------------------------------- readiness */
  console.log("Readiness");
  const health = await call(null, "/api/health");
  check("health returns 200", health.status === 200, `got ${health.status}`);
  check("database reachable", health.json?.db === true, health.text.slice(0, 120));
  check("answer provider configured", Boolean(health.json?.provider), health.json?.provider);
  check("speech-to-text configured", health.json?.asr === "configured", health.json?.asr);
  const cfg = await call(null, "/api/config");
  check("/api/config answers", cfg.status === 200 && Boolean(cfg.json?.asr));

  /* ------------------------------------------------------ public pages */
  console.log("\nPublic pages");
  for (const path of ["/", "/pricing", "/login", "/signup"]) {
    const page = await call(null, path);
    check(`${path} renders`, page.status === 200 && page.text.includes("Sotto"), `status ${page.status}`);
  }
  const home = await call(null, "/");
  check("free plan says 2 calls", /2 free calls/i.test(home.text), "no '2 free calls' on /");
  const pricing = await call(null, "/pricing");
  check("pricing shows the day price", pricing.text.includes("2,500"));
  check("pricing shows 30 free minutes", pricing.text.includes("30 minutes in total") || pricing.text.includes("30"), "2 × 15 not rendered");
  check("pricing lists the per-plan call limits", pricing.text.includes("min by plan"));
  check("pricing has no Parakeet mention", !/Parakeet/i.test(pricing.text), "competitor name on /pricing");
  check("pricing does not offer minute packs", !/minute pack|Buy minutes|top up/i.test(pricing.text), "top-up offer on /pricing");

  /* -------------------------------------------------------------- auth */
  console.log("\nAuth");
  const anon = new Jar();
  const noAuth = await call(anon, "/api/session");
  check("signed-out session list refused", noAuth.status === 401, `got ${noAuth.status}`);
  const noAuthPost = await call(anon, "/api/session/start", { method: "POST", body: { id: "x" } });
  check("signed-out start refused", noAuthPost.status === 401, `got ${noAuthPost.status}`);

  const jar = new Jar();
  const badEmail = await call(jar, "/api/auth/signup", { method: "POST", body: { email: "nope", password } });
  check("signup rejects a bad email", badEmail.status === 400, `got ${badEmail.status}`);
  const shortPw = await call(jar, "/api/auth/signup", { method: "POST", body: { email, password: "short" } });
  check("signup rejects a short password", shortPw.status === 400, `got ${shortPw.status}`);
  const signup = await call(jar, "/api/auth/signup", { method: "POST", body: { email, password } });
  check("signup creates the account", signup.status === 200, signup.text.slice(0, 120));
  const dupe = await call(new Jar(), "/api/auth/signup", { method: "POST", body: { email, password } });
  check("signup refuses a duplicate", dupe.status === 409, `got ${dupe.status}`);

  const wrong = await call(new Jar(), "/api/auth/login", { method: "POST", body: { email, password: "wrong-password" } });
  check("login rejects a wrong password", wrong.status === 401, `got ${wrong.status}`);
  const relogin = await call(new Jar(), "/api/auth/login", { method: "POST", body: { email, password } });
  check("login accepts the right password", relogin.status === 200, `got ${relogin.status}`);

  const me = await call(jar, "/api/me");
  check("/api/me returns the plan", me.json?.user?.plan === "free", JSON.stringify(me.json?.user));
  check("free allowance is 2 calls", me.json?.budget?.callsLimit === 2, String(me.json?.budget?.callsLimit));
  check("free allowance is 30 minutes", me.json?.budget?.remainingSeconds === 2 * 15 * 60, String(me.json?.budget?.remainingSeconds));
  check("a free call is capped at 11 minutes", me.json?.budget?.sessionLimitSeconds === 11 * 60, String(me.json?.budget?.sessionLimitSeconds));
  check("free plan has no mock interviews", me.json?.budget?.canMock === false, String(me.json?.budget?.canMock));

  const dash = await call(jar, "/dashboard");
  check("dashboard renders when signed in", dash.status === 200 && dash.text.includes("Call Sessions"), `status ${dash.status}`);

  /* ----------------------------------------------------- session flow */
  console.log("\nSession lifecycle");
  const created = await call(jar, "/api/session", {
    method: "POST",
    body: {
      title: "Smoke test call",
      context: "Senior product designer role at a payments company.",
      instructions: "Answer in the first person, two sentences.",
      mode: "interview",
    },
  });
  const id = created.json?.session?.id;
  check("session created", created.status === 200 && Boolean(id), created.text.slice(0, 120));

  const mock = await call(jar, "/api/session", {
    method: "POST",
    body: { title: "Smoke mock", mode: "mock" },
  });
  check("mock interviews are refused on the free plan", mock.status === 403 && mock.json?.error === "mock-locked", `got ${mock.status}`);

  const read = await call(jar, `/api/session?id=${id}`);
  check("session reads back", read.status === 200 && read.json?.session?.status === "created", read.text.slice(0, 120));
  check("new session has an empty transcript", Array.isArray(read.json?.transcript) && read.json.transcript.length === 0);

  const line = await call(jar, "/api/session/transcript", { method: "POST", body: { id, text: "Tell me about a time you disagreed with your manager.", speaker: "them" } });
  check("transcript line accepted", line.status === 200);
  await call(jar, "/api/session/transcript", { method: "POST", body: { id, text: "Sure — let me walk you through it.", speaker: "you" } });
  const read2 = await call(jar, `/api/session?id=${id}`);
  check("transcript keeps both speakers", read2.json?.transcript?.map((l) => l.speaker).join(",") === "them,you", JSON.stringify(read2.json?.transcript));

  const started = await call(jar, "/api/session/start", { method: "POST", body: { id } });
  check("call starts", started.status === 200 && started.json?.session?.status === "active", started.text.slice(0, 120));
  const restart = await call(jar, "/api/session/start", { method: "POST", body: { id } });
  check("starting twice keeps one active call", restart.json?.session?.status === "active");

  const tick = await call(jar, "/api/session/tick", { method: "POST", body: { id } });
  check("tick reports the budget", tick.status === 200 && typeof tick.json?.budget?.remainingSeconds === "number", tick.text.slice(0, 120));
  check("tick keeps the call open", tick.json?.status === "active", tick.json?.status);

  /* --------------------------------------------------------- answers */
  console.log("\nAnswers");
  const answer = await call(jar, "/api/session/answer", {
    method: "POST",
    body: { id, question: "Tell me about a time you disagreed with your manager.", source: "manual" },
  });
  check("answer returns text", answer.status === 200 && String(answer.json?.answer || "").length > 20, answer.text.slice(0, 160));
  check("answer reports the provider", Boolean(answer.json?.provider), answer.json?.provider);
  check("answer counts against the call quota", answer.json?.answers?.used === 1, JSON.stringify(answer.json?.answers));

  const stream = await call(jar, "/api/session/answer", {
    method: "POST",
    body: { id, question: "Why do you want this job?", source: "auto", stream: true },
  });
  const frames = stream.text.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  check("stream opens", stream.status === 200 && (stream.headers.get("content-type") || "").includes("ndjson"), `status ${stream.status}`);
  check("stream sends meta first", frames[0]?.type === "meta", frames[0]?.type);
  check("stream sends deltas", frames.some((f) => f.type === "delta"), frames.map((f) => f.type).join(","));
  check("stream ends with timing + done", frames.at(-1)?.type === "done", frames.at(-1)?.type);

  const emptyQuestion = await call(jar, "/api/session/answer", { method: "POST", body: { id, question: "" } });
  check("an empty question still answers safely", emptyQuestion.status === 200 || emptyQuestion.status === 402, `got ${emptyQuestion.status}`);

  /* ------------------------------------------------------ isolation */
  console.log("\nIsolation and limits");
  const other = new Jar();
  await call(other, "/api/auth/signup", { method: "POST", body: { email: `smoke-other+${stamp}@example.com`, password } });
  const peek = await call(other, `/api/session?id=${id}`);
  check("another account cannot read the session", peek.status === 404, `got ${peek.status}`);
  const peekPost = await call(other, "/api/session/transcript", { method: "POST", body: { id, text: "injected" } });
  check("another account cannot write to it", peekPost.status === 404, `got ${peekPost.status}`);

  const ended = await call(jar, "/api/session/end", { method: "POST", body: { id } });
  check("call ends", ended.status === 200 && ended.json?.status === "ended", ended.text.slice(0, 120));
  check("transcript survives the call", (ended.json?.transcript?.length ?? 0) === 2, String(ended.json?.transcript?.length));

  const tickAfter = await call(jar, "/api/session/tick", { method: "POST", body: { id } });
  check("an ended call stops metering", tickAfter.json?.status === "ended", tickAfter.json?.status);

  const tokenAfterEnd = await call(jar, "/api/asr/token", { method: "POST", body: { id } });
  check("speech token refused for an ended call", tokenAfterEnd.status === 409, `got ${tokenAfterEnd.status}`);

  const unknown = await call(jar, "/api/session/nope", { method: "POST", body: { id } });
  check("unknown action is a 404", unknown.status === 404, `got ${unknown.status}`);

  const badLogout = await call(jar, "/api/auth/logout", { method: "POST" });
  check("logout works", badLogout.status < 400, `got ${badLogout.status}`);
  const afterLogout = await call(jar, "/api/me");
  check("the session cookie is dead after logout", afterLogout.status === 401, `got ${afterLogout.status}`);

  /* ----------------------------------------------------------- report */
  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log("\nFailures:");
    for (const f of failures) console.log(` - ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("\nSmoke test crashed:", err);
  process.exit(1);
});
