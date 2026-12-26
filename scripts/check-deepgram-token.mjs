/**
 * Checks whether the Deepgram key in .env can mint browser tokens.
 *
 * Fast live streaming needs a key that can call /v1/auth/grant, which needs
 * the Member (or higher) role in the Deepgram console. That check uses the
 * same lookup as /api/asr/token: DEEPGRAM_TOKEN_API_KEY first, then
 * DEEPGRAM_API_KEY.
 *
 * Run: node scripts/check-deepgram-token.mjs
 * The key is never printed.
 */
import { readFileSync } from "node:fs";

let raw = "";
try {
  raw = readFileSync(".env", "utf8");
} catch {
  console.error(".env not found");
  process.exit(1);
}

const env = {};
for (const line of raw.split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eq = trimmed.indexOf("=");
  if (eq < 0) continue;
  const key = trimmed.slice(0, eq).trim();
  let value = trimmed.slice(eq + 1).trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  env[key] = value;
}

const name = env.DEEPGRAM_TOKEN_API_KEY
  ? "DEEPGRAM_TOKEN_API_KEY"
  : env.DEEPGRAM_API_KEY
    ? "DEEPGRAM_API_KEY"
    : "";
if (!name || !env[name]) {
  console.log("No Deepgram key in .env. Calls will use browser speech or rolling mode.");
  process.exit(1);
}

console.log(`Checking ${name} (${env[name].length} characters)...`);

const res = await fetch("https://api.deepgram.com/v1/auth/grant?ttl_seconds=60", {
  method: "POST",
  headers: {
    Authorization: `Token ${env[name]}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ ttl_seconds: 60 }),
});

if (res.status === 200) {
  const json = await res.json().catch(() => ({}));
  console.log(
    json.access_token
      ? "OK: token granted. Live calls will use Deepgram stream (fast, word by word)."
      : "Unexpected reply: 200 but no token returned.",
  );
  process.exit(json.access_token ? 0 : 1);
}

let detail = "";
try {
  const json = await res.json();
  detail = `${json.err_code || ""} ${json.err_msg || ""}`.trim();
} catch {
  /* no body */
}

if (res.status === 401) {
  console.log(`FAIL (401): the key is wrong or was revoked. ${detail}`);
} else if (res.status === 403) {
  console.log(
    `FAIL (403): the key cannot mint browser tokens. It needs the Member role. Calls fall back to slow rolling mode. ${detail}`,
  );
} else {
  console.log(`FAIL (${res.status}): Deepgram did not grant a token. ${detail}`);
}
process.exit(1);
