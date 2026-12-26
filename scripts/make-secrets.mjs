/**
 * Copies a few keys out of .env into individual files under .secrets/ so
 * `sites_set_secret` can upload them without the values ever being printed.
 * Run: node scripts/make-secrets.mjs DEEPGRAM_API_KEY GOOGLE_API_KEY
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const wanted = process.argv.slice(2);
if (!wanted.length) {
  console.error("usage: node scripts/make-secrets.mjs KEY [KEY...]");
  process.exit(1);
}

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

mkdirSync(".secrets", { recursive: true });
for (const key of wanted) {
  const value = env[key];
  if (!value) {
    console.log(`${key}: missing in .env, skipped`);
    continue;
  }
  writeFileSync(`.secrets/${key}`, value, "utf8");
  console.log(`${key}: written (${value.length} bytes)`);
}
