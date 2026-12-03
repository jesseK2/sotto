/**
 * Custom Next.js server.
 *
 * Two jobs Next can't do from a route handler:
 *   1. proxy the browser's audio socket to the speech-to-text provider
 *   2. cut the audio the moment the account's minutes run out
 */
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import next from "next";
import { WebSocketServer, WebSocket } from "ws";

// .env is loaded here because this file runs before Next touches it.
try {
  process.loadEnvFile?.();
} catch {
  /* no .env yet */
}

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "127.0.0.1";

const DB_FILE =
  process.env.DATABASE_FILE || path.join(process.cwd(), "data", "app.db");
mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new DatabaseSync(DB_FILE);
db.exec("PRAGMA journal_mode = WAL");

const app = next({ dev, hostname: host, port });
const handle = app.getRequestHandler();
const server = createServer((req, res) => handle(req, res));
const wss = new WebSocketServer({ noServer: true });

function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1));
  }
  return out;
}

function authUser(cookieHeader) {
  const token = parseCookies(cookieHeader).cc_session;
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.plan, u.unlimited, u.free_seconds_used,
              u.period_seconds_used, u.period_ends_at
         FROM auth_sessions a JOIN users u ON u.id = a.user_id
        WHERE a.token = ? AND a.expires_at > ?`,
    )
    .get(token, Date.now());
  return row || null;
}

function remainingSeconds(user) {
  if (!user) return 0;
  if (user.unlimited) return 100 * 365 * 86400; // no monthly cap
  const allowance =
    (user.plan === "free" ? 20 : user.plan === "pro" ? 600 : 2000) * 60;
  const used =
    user.plan === "free" ? user.free_seconds_used : user.period_seconds_used;
  return Math.max(0, allowance - Number(used || 0));
}

const DG_KEY = process.env.DEEPGRAM_API_KEY || "";

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (url.pathname !== "/api/stream") return; // not ours, leave it alone
  wss.handleUpgrade(req, socket, head, (ws) => handleStream(ws, url, req));
});

function handleStream(ws, url, req) {
  const sessionId = url.searchParams.get("id") || "";
  const user = authUser(req.headers.cookie);
  const session = db
    .prepare("SELECT * FROM call_sessions WHERE id = ?")
    .get(sessionId);

  if (!user || !session || session.user_id !== user.id) {
    ws.close(4003, "unauthorized");
    return;
  }
  if (!DG_KEY) {
    ws.close(4001, "no-asr-key");
    return;
  }
  if (remainingSeconds(user) <= 0) {
    ws.close(4002, "out-of-minutes");
    return;
  }

  const params = new URLSearchParams({
    encoding: "linear16",
    sample_rate: "16000",
    channels: "1",
    model: process.env.DEEPGRAM_MODEL || "nova-2",
    language: process.env.DEEPGRAM_LANGUAGE || "en",
    interim_results: "true",
    smart_format: "true",
    punctuate: "true",
    endpointing: "300",
  });

  const upstream = new WebSocket(
    `wss://api.deepgram.com/v1/listen?${params.toString()}`,
    { headers: { Authorization: `Token ${DG_KEY}` } },
  );

  const startedAt = session.started_at || Date.now();
  const budgetAtStart = remainingSeconds(user);

  const guard = setInterval(() => {
    const live = db
      .prepare("SELECT status, started_at FROM call_sessions WHERE id = ?")
      .get(sessionId);
    if (!live || live.status !== "active") {
      clearInterval(guard);
      ws.close(4004, "session-ended");
      return;
    }
    if (Date.now() - startedAt > (budgetAtStart + 2) * 1000) {
      clearInterval(guard);
      ws.close(4002, "out-of-minutes");
      return;
    }
    // one call can run for sessionMinutes — 40 for paid and owner accounts
    const capSeconds =
      user.unlimited || user.plan !== "free" ? 40 * 60 : 20 * 60;
    if (Date.now() - startedAt > (capSeconds + 2) * 1000) {
      clearInterval(guard);
      ws.close(4006, "interview-limit");
    }
  }, 5000);

  const shutdown = () => {
    clearInterval(guard);
    try {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({ type: "CloseStream" }));
      upstream.close();
    } catch {
      /* ignore */
    }
  };

  upstream.on("open", () => ws.send(JSON.stringify({ type: "asr-ready" })));

  upstream.on("message", (raw) => {
    let data;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (data.type !== "Results") return;
    const alt = data.channel?.alternatives?.[0];
    const text = (alt?.transcript || "").trim();
    if (!text) return;
    ws.send(
      JSON.stringify({
        type: data.is_final ? "final" : "partial",
        text,
      }),
    );
  });

  upstream.on("error", (err) => {
    console.error("[deepgram]", err?.message || err);
    ws.close(4010, "asr-error");
  });

  upstream.on("close", () => {
    clearInterval(guard);
    if (ws.readyState === WebSocket.OPEN) ws.close(4005, "asr-closed");
  });

  ws.on("message", (data, isBinary) => {
    if (!isBinary) return;
    if (upstream.readyState === WebSocket.OPEN) upstream.send(data);
  });

  ws.on("close", shutdown);
  ws.on("error", shutdown);
}

app.prepare().then(() => {
  server.listen(port, host, () => {
    console.log(`> Sotto ready on http://${host}:${port}`);
    console.log(
      DG_KEY
        ? "> Speech to text: Deepgram"
        : "> Speech to text: no DEEPGRAM_API_KEY, browser fallback",
    );
  });
});
