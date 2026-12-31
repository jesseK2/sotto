/**
 * Polar agent signup helper (https://polar.sh/auth.md).
 *
 * The agent registers itself, gets a short-lived access token, creates the
 * organization and products, then hands the organization to the owner with a
 * claim link and code. State lives in .secrets/ (gitignored).
 *
 *   node scripts/polar-agent.mjs signup [prod|sandbox]
 *   node scripts/polar-agent.mjs token  [prod|sandbox]
 *   node scripts/polar-agent.mjs org    [prod|sandbox] [name] [slug]
 *   node scripts/polar-agent.mjs claim  [prod|sandbox] <owner email>
 *   node scripts/polar-agent.mjs poll   [prod|sandbox]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const action = process.argv[2];
const envName = process.argv[3] === "sandbox" ? "sandbox" : "prod";
const api =
  envName === "sandbox"
    ? "https://sandbox-api.polar.sh"
    : "https://api.polar.sh";
const statePath = `.secrets/polar-agent-${envName}.json`;

const load = () => JSON.parse(readFileSync(statePath, "utf8"));
const save = (state) => {
  mkdirSync(".secrets", { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2));
};

async function request(path, init = {}) {
  const res = await fetch(`${api}${path}`, init);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 300) };
  }
  return { ok: res.ok, status: res.status, json };
}

async function getToken(state) {
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: state.identity_assertion,
  });
  const res = await request("/v1/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(
      `token ${res.status}: ${JSON.stringify(res.json).slice(0, 300)}`,
    );
  }
  return res.json.access_token;
}

if (action === "signup") {
  const res = await request("/v1/agent/identity", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "anonymous",
      name: "Sotto setup agent (Freebuff)",
    }),
  });
  if (!res.ok) {
    console.error("signup failed", res.status, JSON.stringify(res.json).slice(0, 400));
    process.exit(1);
  }
  const data = res.json;
  save({
    environment: envName,
    api,
    registration_id: data.registration_id,
    identity_assertion: data.identity_assertion,
    assertion_expires: data.assertion_expires,
    claim_token: data.claim_token,
    claim_token_expires: data.claim_token_expires,
    created_at: new Date().toISOString(),
  });
  console.log(`signed up in ${envName}: ${data.registration_id}`);
  console.log(`identity expires: ${data.assertion_expires}`);
  console.log(`claim token expires: ${data.claim_token_expires}`);
  console.log(`state saved to ${statePath}`);
} else if (action === "token") {
  const state = load();
  console.log(await getToken(state));
} else if (action === "org") {
  const state = load();
  const name = process.argv[4] || "Sotto";
  const slug = process.argv[5] || "sotto";
  const token = await getToken(state);
  const res = await request("/v1/organizations/", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "Polar-Version": "2026-10",
    },
    body: JSON.stringify({ name, slug }),
  });
  if (!res.ok) {
    console.error("org failed", res.status, JSON.stringify(res.json).slice(0, 400));
    process.exit(1);
  }
  state.organization = {
    id: res.json.id,
    name: res.json.name,
    slug: res.json.slug,
  };
  save(state);
  console.log(`organization created: ${res.json.name} (${res.json.slug}) id=${res.json.id}`);
} else if (action === "claim") {
  const state = load();
  const email = process.argv[4];
  if (!email) {
    console.error("usage: node scripts/polar-agent.mjs claim [prod|sandbox] <owner email>");
    process.exit(1);
  }
  const res = await request("/v1/agent/identity/claim", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ claim_token: state.claim_token, email }),
  });
  if (!res.ok) {
    console.error("claim failed", res.status, JSON.stringify(res.json).slice(0, 400));
    process.exit(1);
  }
  state.claim = {
    email,
    status: res.json.status,
    expires_at: res.json.expires_at,
    user_code: res.json.claim_attempt?.user_code,
    verification_uri: res.json.claim_attempt?.verification_uri,
  };
  save(state);
  console.log(`claim started for ${email}`);
  console.log(`open: ${state.claim.verification_uri}`);
  console.log(`code: ${state.claim.user_code}`);
  console.log(`expires: ${state.claim.expires_at}`);
} else if (action === "poll") {
  const state = load();
  const body = new URLSearchParams({
    grant_type: "urn:workos:agent-auth:grant-type:claim",
    claim_token: state.claim_token,
  });
  const res = await request("/v1/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (res.ok && res.json.access_token) {
    state.identity_assertion = res.json.identity_assertion || state.identity_assertion;
    state.assertion_expires = res.json.assertion_expires || state.assertion_expires;
    state.claimed_at = new Date().toISOString();
    state.access_token = res.json.access_token;
    delete state.claim_token;
    save(state);
    console.log("claimed: organization now belongs to the owner");
  } else {
    console.log("not yet:", res.status, res.json.error || JSON.stringify(res.json).slice(0, 200));
    process.exitCode = 2;
  }
} else {
  console.error("usage: node scripts/polar-agent.mjs <signup|token|org|claim|poll> [prod|sandbox] ...");
  process.exit(1);
}
