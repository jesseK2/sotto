/**
 * Custom Next.js server.
 *
 * It only hosts Next. Live transcription runs browser-to-provider with a
 * short-lived token, so there is no audio proxy here and nothing that ties the
 * app to a long-lived Node process — the same code runs on Workers.
 *
 * .env is loaded here because this file runs before Next touches it.
 */
import { createServer } from "node:http";
import next from "next";

try {
  process.loadEnvFile?.();
} catch {
  /* no .env yet */
}

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "127.0.0.1";

const app = next({ dev, hostname: host, port });
const handle = app.getRequestHandler();
const server = createServer((req, res) => handle(req, res));

app.prepare().then(() => {
  server.listen(port, host, () => {
    console.log(`> Sotto ready on http://${host}:${port}`);
    console.log(
      process.env.DEEPGRAM_API_KEY
        ? "> Speech to text: Deepgram (direct from the browser)"
        : "> Speech to text: no DEEPGRAM_API_KEY, browser fallback",
    );
  });
});
