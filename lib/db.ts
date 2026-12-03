import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  FREE_CALLS,
  PAID_SESSION_MINUTES,
  isUnlimitedEmail,
  minutesFor,
  sessionMinutesFor,
} from "./plans";

const DB_FILE =
  process.env.DATABASE_FILE || path.join(process.cwd(), "data", "app.db");

type Row = Record<string, any>;

declare global {
  // eslint-disable-next-line no-var
  var __ccDb: DatabaseSync | undefined;
}

function open(): DatabaseSync {
  if (globalThis.__ccDb) return globalThis.__ccDb;
  mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const db = new DatabaseSync(DB_FILE);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      plan TEXT NOT NULL DEFAULT 'free',
      free_seconds_used INTEGER NOT NULL DEFAULT 0,
      free_answers_used INTEGER NOT NULL DEFAULT 0,
      period_seconds_used INTEGER NOT NULL DEFAULT 0,
      period_ends_at INTEGER,
      stripe_customer_id TEXT,
      stripe_subscription_id TEXT
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS call_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT,
      context TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'interview',
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      last_tick_at INTEGER,
      ended_at INTEGER,
      seconds_used INTEGER NOT NULL DEFAULT 0,
      answers_used INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'created',
      transcript TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS stripe_events (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON call_sessions(user_id, created_at DESC);
  `);
  globalThis.__ccDb = db;
  return db;
}

/**
 * Schema added after the first release. This runs once per loaded copy of the
 * module rather than once per process, so a hot reload picks up new tables and
 * columns without a restart — the connection itself is cached on globalThis.
 */
let schemaChecked = false;

function ensureSchema(instance: DatabaseSync) {
  if (schemaChecked) return;
  instance.exec(`
    CREATE TABLE IF NOT EXISTS answer_metrics (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      ttft_ms INTEGER,
      total_ms INTEGER NOT NULL,
      provider TEXT,
      model TEXT,
      source TEXT,
      question_chars INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_metrics_session ON answer_metrics(session_id, created_at);
  `);

  // CREATE TABLE IF NOT EXISTS never adds columns to an existing database.
  const userColumns = instance.prepare("PRAGMA table_info(users)").all() as {
    name: string;
  }[];
  if (!userColumns.some((c) => c.name === "free_answers_used")) {
    instance.exec(
      "ALTER TABLE users ADD COLUMN free_answers_used INTEGER NOT NULL DEFAULT 0",
    );
  }
  if (!userColumns.some((c) => c.name === "unlimited")) {
    instance.exec(
      "ALTER TABLE users ADD COLUMN unlimited INTEGER NOT NULL DEFAULT 0",
    );
  }
  const sessionColumns = instance
    .prepare("PRAGMA table_info(call_sessions)")
    .all() as { name: string }[];
  if (!sessionColumns.some((c) => c.name === "answers_used")) {
    instance.exec(
      "ALTER TABLE call_sessions ADD COLUMN answers_used INTEGER NOT NULL DEFAULT 0",
    );
  }
  if (!sessionColumns.some((c) => c.name === "model")) {
    instance.exec("ALTER TABLE call_sessions ADD COLUMN model TEXT");
  }
  if (!sessionColumns.some((c) => c.name === "language")) {
    instance.exec("ALTER TABLE call_sessions ADD COLUMN language TEXT");
  }
  schemaChecked = true;
}

export function db(): DatabaseSync {
  const instance = open();
  ensureSchema(instance);
  return instance;
}

/* ---------------------------------------------------------------- users */

export type User = {
  id: string;
  email: string;
  password_hash: string;
  created_at: number;
  plan: string;
  free_seconds_used: number;
  free_answers_used: number;
  period_seconds_used: number;
  period_ends_at: number | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  /** 1 for allowlisted accounts: no monthly cap, no answer cap. */
  unlimited: number;
};

/** Persists the unlimited flag the first time an allowlisted account is seen. */
function applyUnlimited(user: User): User {
  if (user.unlimited || !isUnlimitedEmail(user.email)) return user;
  db().prepare("UPDATE users SET unlimited = 1 WHERE id = ?").run(user.id);
  return { ...user, unlimited: 1 };
}

export function setUserPassword(userId: string, passwordHash: string): void {
  db().prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
    passwordHash,
    userId,
  );
}

export function getUserByEmail(email: string): User | undefined {
  const row = db()
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(email.trim().toLowerCase()) as User | undefined;
  return row ? applyUnlimited(row) : undefined;
}

export function getUser(id: string): User | undefined {
  const row = db().prepare("SELECT * FROM users WHERE id = ?").get(id) as
    | User
    | undefined;
  return row ? applyUnlimited(row) : undefined;
}

export function createUser(email: string, passwordHash: string): User {
  const id = randomUUID();
  db()
    .prepare(
      "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
    )
    .run(id, email.trim().toLowerCase(), passwordHash, Date.now());
  return getUser(id)!;
}

/* --------------------------------------------------------- auth sessions */

export function createAuthSession(userId: string, days = 30): string {
  const token = randomUUID() + randomUUID();
  db()
    .prepare(
      "INSERT INTO auth_sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
    )
    .run(token, userId, Date.now() + days * 86400_000);
  return token;
}

export function userForToken(token: string | undefined): User | undefined {
  if (!token) return undefined;
  const row = db()
    .prepare("SELECT user_id, expires_at FROM auth_sessions WHERE token = ?")
    .get(token) as Row | undefined;
  if (!row) return undefined;
  if (Number(row.expires_at) < Date.now()) {
    db().prepare("DELETE FROM auth_sessions WHERE token = ?").run(token);
    return undefined;
  }
  return getUser(String(row.user_id));
}

export function deleteAuthSession(token: string | undefined) {
  if (!token) return;
  db().prepare("DELETE FROM auth_sessions WHERE token = ?").run(token);
}

/* ---------------------------------------------------------------- usage */

const MONTH_MS = 30 * 86400_000;

/** Rolls a paid subscription period forward when it has expired. */
function rollPeriod(user: User): User {
  if (user.plan === "free" || !user.period_ends_at) return user;
  if (Date.now() < user.period_ends_at) return user;
  const next = user.period_ends_at + MONTH_MS;
  db()
    .prepare(
      "UPDATE users SET period_seconds_used = 0, period_ends_at = ? WHERE id = ?",
    )
    .run(next, user.id);
  return getUser(user.id)!;
}

/** Suggested answers allowed in each call on the free plan. */
export const FREE_ANSWERS = 20;

export type Budget = {
  plan: string;
  planName: string;
  allowanceSeconds: number;
  usedSeconds: number;
  remainingSeconds: number;
  periodEndsAt: number | null;
  isFree: boolean;
  /** Allowlisted account: no monthly cap and no per-call answer cap. */
  unlimited: boolean;
  /** Longest single interview this plan allows, in seconds. */
  sessionLimitSeconds: number;
  /** Calls used out of the free allowance (0 on paid plans). */
  callsUsed: number;
  callsLimit: number | null;
};

/** Stand-in allowance for unlimited accounts, so the budget shape stays numeric. */
export const UNLIMITED_SECONDS = 100 * 365 * 86400;

export function budgetFor(userId: string): Budget {
  const fresh = getUser(userId)!;
  const u = rollPeriod(fresh);
  const unlimited = !!u.unlimited;
  const isFree = !unlimited && u.plan === "free";
  const allowanceSeconds = unlimited
    ? UNLIMITED_SECONDS
    : minutesFor(u.plan) * 60;
  const usedSeconds = isFree ? u.free_seconds_used : u.period_seconds_used;
  return {
    plan: u.plan,
    planName: unlimited
      ? "Unlimited"
      : u.plan === "free"
        ? "Free"
        : u.plan === "pro"
          ? "Pro"
          : "Max",
    allowanceSeconds,
    usedSeconds,
    remainingSeconds: unlimited
      ? UNLIMITED_SECONDS
      : Math.max(0, allowanceSeconds - usedSeconds),
    periodEndsAt: isFree ? null : (u.period_ends_at ?? null),
    isFree,
    unlimited,
    sessionLimitSeconds: unlimited
      ? PAID_SESSION_MINUTES * 60
      : sessionMinutesFor(u.plan) * 60,
    callsUsed: isFree
      ? Math.min(
          FREE_CALLS,
          Math.ceil(u.free_seconds_used / Math.max(1, sessionMinutesFor("free") * 60)),
        )
      : 0,
    callsLimit: isFree ? FREE_CALLS : null,
  };
}

/**
 * Claims one suggested answer for a call. Free accounts get FREE_ANSWERS per
 * call (so every one of their 20 free calls behaves the same); paid plans are
 * unlimited, bounded only by their minutes.
 */
export function consumeAnswer(
  sessionId: string,
  userId: string,
): { allowed: boolean; used: number; limit: number | null } {
  const user = rollPeriod(getUser(userId)!);
  const session = getCallSession(sessionId);
  const limit =
    user.plan === "free" && !user.unlimited ? FREE_ANSWERS : null;
  const used = session?.answers_used ?? 0;

  if (limit !== null && used >= limit) {
    return { allowed: false, used, limit };
  }
  db()
    .prepare("UPDATE call_sessions SET answers_used = answers_used + 1 WHERE id = ?")
    .run(sessionId);
  return { allowed: true, used: used + 1, limit };
}

export function sessionAnswerQuota(sessionId: string, userId: string): {
  used: number;
  limit: number | null;
} {
  const user = rollPeriod(getUser(userId)!);
  const session = getCallSession(sessionId);
  return {
    used: session?.answers_used ?? 0,
    limit: user.plan === "free" && !user.unlimited ? FREE_ANSWERS : null,
  };
}

function addUsedSeconds(userId: string, seconds: number) {
  const u = rollPeriod(getUser(userId)!);
  if (u.unlimited) return; // nothing to meter against
  if (u.plan === "free") {
    db()
      .prepare(
        "UPDATE users SET free_seconds_used = free_seconds_used + ? WHERE id = ?",
      )
      .run(seconds, userId);
  } else {
    db()
      .prepare(
        "UPDATE users SET period_seconds_used = period_seconds_used + ? WHERE id = ?",
      )
      .run(seconds, userId);
  }
}

export function setPlan(
  userId: string,
  plan: string,
  opts: { stripeCustomerId?: string; stripeSubscriptionId?: string } = {},
) {
  const now = Date.now();
  db()
    .prepare(
      `UPDATE users SET plan = ?, period_seconds_used = 0, period_ends_at = ?,
        stripe_customer_id = COALESCE(?, stripe_customer_id),
        stripe_subscription_id = COALESCE(?, stripe_subscription_id)
       WHERE id = ?`,
    )
    .run(
      plan,
      plan === "free" ? null : now + MONTH_MS,
      opts.stripeCustomerId ?? null,
      opts.stripeSubscriptionId ?? null,
      userId,
    );
}

export function userByStripeCustomer(customerId: string): User | undefined {
  return db()
    .prepare("SELECT * FROM users WHERE stripe_customer_id = ?")
    .get(customerId) as User | undefined;
}

export function rememberStripeEvent(id: string): boolean {
  const exists = db()
    .prepare("SELECT id FROM stripe_events WHERE id = ?")
    .get(id);
  if (exists) return false;
  db()
    .prepare("INSERT INTO stripe_events (id, created_at) VALUES (?, ?)")
    .run(id, Date.now());
  return true;
}

/* ------------------------------------------------------- call sessions */

export type CallSession = {
  id: string;
  user_id: string;
  title: string;
  context: string;
  instructions: string;
  mode: string;
  model: string | null;
  language: string | null;
  created_at: number;
  started_at: number | null;
  last_tick_at: number | null;
  ended_at: number | null;
  seconds_used: number;
  answers_used: number;
  status: "created" | "active" | "ended";
  transcript: string;
};

export function createCallSession(
  userId: string,
  input: {
    title: string;
    context: string;
    instructions: string;
    mode: string;
    model?: string;
    language?: string;
  },
): CallSession {
  const id = randomUUID();
  db()
    .prepare(
      `INSERT INTO call_sessions (id, user_id, title, context, instructions, mode, model, language, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      userId,
      input.title.slice(0, 160),
      input.context.slice(0, 20000),
      input.instructions.slice(0, 4000),
      input.mode === "regular" ? "regular" : "interview",
      (input.model || "").slice(0, 80) || null,
      (input.language || "").slice(0, 40) || null,
      Date.now(),
    );
  return getCallSession(id)!;
}

export function getCallSession(id: string): CallSession | undefined {
  return db()
    .prepare("SELECT * FROM call_sessions WHERE id = ?")
    .get(id) as CallSession | undefined;
}

export function listCallSessions(userId: string, limit = 20): CallSession[] {
  return db()
    .prepare(
      "SELECT * FROM call_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
    )
    .all(userId, limit) as CallSession[];
}

export function startCallSession(id: string): CallSession {
  const now = Date.now();
  db()
    .prepare(
      `UPDATE call_sessions SET status = 'active', started_at = ?, last_tick_at = ?
       WHERE id = ? AND status = 'created'`,
    )
    .run(now, now, id);
  return getCallSession(id)!;
}

/** Charges the wall-clock seconds since the last tick to the account. */
function meterSession(id: string): {
  session: CallSession;
  budget: Budget;
} | undefined {
  const session = getCallSession(id);
  if (!session) return undefined;
  if (session.status !== "active") {
    return { session, budget: budgetFor(session.user_id) };
  }

  const now = Date.now();
  const last = session.last_tick_at ?? session.started_at ?? now;
  const delta = Math.max(0, Math.min(Math.round((now - last) / 1000), 3600));

  if (delta > 0) {
    addUsedSeconds(session.user_id, delta);
    db()
      .prepare(
        "UPDATE call_sessions SET seconds_used = seconds_used + ?, last_tick_at = ? WHERE id = ?",
      )
      .run(delta, now, id);
  } else {
    db()
      .prepare("UPDATE call_sessions SET last_tick_at = ? WHERE id = ?")
      .run(now, id);
  }

  return { session: getCallSession(id)!, budget: budgetFor(session.user_id) };
}

/**
 * Server-authoritative metering. Every call adds the wall-clock time since the
 * last tick to the user's budget; when the budget is spent the session ends.
 */
export function tickCallSession(id: string):
  | {
      session: CallSession;
      budget: Budget;
      limitReached?: "minutes" | "interview";
    }
  | undefined {
  const result = meterSession(id);
  if (!result) return undefined;
  if (result.session.status !== "active") return result;

  const { budget, session } = result;
  const overPlanMinutes = budget.remainingSeconds <= 0;
  const overInterviewLimit = session.seconds_used >= budget.sessionLimitSeconds;
  if (!overPlanMinutes && !overInterviewLimit) return result;

  db()
    .prepare(
      `UPDATE call_sessions SET status = 'ended', ended_at = ?
       WHERE id = ? AND status = 'active'`,
    )
    .run(Date.now(), id);
  return {
    session: getCallSession(id)!,
    budget,
    limitReached: overInterviewLimit ? ("interview" as const) : ("minutes" as const),
  };
}

export function endCallSession(id: string) {
  meterSession(id);
  db()
    .prepare(
      `UPDATE call_sessions SET status = 'ended', ended_at = ?
       WHERE id = ? AND status != 'ended'`,
    )
    .run(Date.now(), id);
}

export function appendTranscript(id: string, text: string) {
  const session = getCallSession(id);
  if (!session) return;
  const line = text.trim();
  if (!line) return;
  let lines: { at: number; text: string }[] = [];
  try {
    lines = JSON.parse(session.transcript || "[]");
  } catch {
    lines = [];
  }
  lines.push({ at: Date.now(), text: line });
  db()
    .prepare("UPDATE call_sessions SET transcript = ? WHERE id = ?")
    .run(JSON.stringify(lines.slice(-500)), id);
}

/* ---------------------------------------------------- answer timings */

export type AnswerTiming = {
  ttftMs: number | null;
  totalMs: number;
};

/** One row per generated answer: how long the first token took, and the whole reply. */
export function recordAnswerTiming(input: {
  sessionId: string;
  userId: string;
  ttftMs: number | null;
  totalMs: number;
  provider: string;
  model: string;
  source: string;
  questionChars: number;
}) {
  db()
    .prepare(
      `INSERT INTO answer_metrics
        (id, session_id, user_id, created_at, ttft_ms, total_ms, provider, model, source, question_chars)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      input.sessionId,
      input.userId,
      Date.now(),
      input.ttftMs,
      input.totalMs,
      input.provider,
      input.model,
      input.source,
      input.questionChars,
    );
}

export function answerTimingStats(sessionId: string): {
  count: number;
  avgTtftMs: number | null;
  avgTotalMs: number | null;
  last: AnswerTiming | null;
} {
  const rows = db()
    .prepare(
      `SELECT ttft_ms, total_ms FROM answer_metrics
        WHERE session_id = ? ORDER BY created_at ASC`,
    )
    .all(sessionId) as { ttft_ms: number | null; total_ms: number }[];
  if (!rows.length) {
    return { count: 0, avgTtftMs: null, avgTotalMs: null, last: null };
  }
  const withTtft = rows.filter((r) => r.ttft_ms != null);
  const avg = (xs: number[]) =>
    Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
  const last = rows[rows.length - 1];
  return {
    count: rows.length,
    avgTtftMs: withTtft.length ? avg(withTtft.map((r) => r.ttft_ms as number)) : null,
    avgTotalMs: avg(rows.map((r) => r.total_ms)),
    last: { ttftMs: last.ttft_ms, totalMs: last.total_ms },
  };
}

export function readTranscript(id: string): { at: number; text: string }[] {
  const session = getCallSession(id);
  if (!session) return [];
  try {
    return JSON.parse(session.transcript || "[]");
  } catch {
    return [];
  }
}
