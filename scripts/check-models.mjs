/**
 * Reports which Gemini models the key in .env can use right now.
 * Prints only the model name and the HTTP status — never the key.
 */
import { readFileSync } from "node:fs";

const env = {};
for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const t = line.trim();
  if (!t || t.startsWith("#")) continue;
  const i = t.indexOf("=");
  if (i < 0) continue;
  env[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^["']|["']$/g, "");
}

const key = env.GOOGLE_API_KEY;
if (!key) {
  console.error("no GOOGLE_API_KEY in .env");
  process.exit(1);
}

const models = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "gemini-2.0-flash",
      "gemini-2.5-flash",
      "gemini-flash-latest",
      "gemini-2.5-flash-lite",
      "gemini-3-flash-preview",
    ];

for (const model of models) {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Say ok." }] }],
        }),
      },
    );
    const text = await res.text();
    const note = res.ok ? "OK" : text.replace(/\s+/g, " ").slice(0, 110);
    console.log(`${model}: ${res.status} ${note}`);
  } catch (err) {
    console.log(`${model}: threw ${String(err?.message || err).slice(0, 110)}`);
  }
}
