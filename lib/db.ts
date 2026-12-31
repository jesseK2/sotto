import { randomUUID } from "node:crypto";
import {
  FREE_CALLS,
  PAID_SESSION_MINUTES,
  PLANS,
  isUnlimitedEmail,
  minutesFor,
  normalizePlan,
  periodMs,
  sessionMinutesFor,
} from "./plans";
import { isPolarId } from "./polar";

/**
 * Data access.
 *
 * The app runs in two places: a Node host (local dev, the Docker/Fly image)
 * and Cloudflare Workers (Freebuff Sites). Workers cannot block on SQLite, so
 * every call here is async and the driver underneath is either:
 *
 *   - D1, when the Worker `DB` binding exists, or
 *   - node:sqlite on local disk, everywhere else.
 *
 * The SQL is plain SQLite in both cases, so the two stay byte-identical.
 */

export type SqlValue = string | number | null;

type Driver = {
  all<T = any>(sql: string, params?: SqlValue[]): Promise<T[]>;
  get<T = any>(sql: string, params?: SqlValue[]): Promise<T | undefined>;
  run(sql: string, params?: SqlValue[]): Promise<void>;
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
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
    stripe_subscription_id TEXT,
    unlimited INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS call_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT,
    context TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'interview',
    model TEXT,
    language TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    last_tick_at INTEGER,
    ended_at INTEGER,
    seconds_used INTEGER NOT NULL DEFAULT 0,
    answers_used INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'created',
    transcript TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS user_documents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'resume',
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    chars INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_documents_user ON user_documents(user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS stripe_events (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS answer_metrics (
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
  )`,
  `CREATE TABLE IF NOT EXISTS session_answers (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    provider TEXT,
    model TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_session_answers_session ON session_answers(session_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON call_sessions(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_metrics_session ON answer_metrics(session_id, created_at)`,
];

/* --------------------------------------------------------------- drivers */

function sqliteDriver(): Driver {
  // Held on globalThis so a hot reload reuses the connection instead of
  // opening a second handle to the same file.
  const g = globalThis as any;
  if (!g.__ccSqlite) {
    g.__ccSqlite = (async () => {
      // Kept as a variable specifier so bundlers leave this alone: it is dead
      // code on Workers, where the D1 branch is always taken.
      const spec = "node:" + "sqlite";
      const { DatabaseSync } = await import(/* webpackIgnore: true */ spec);
      const { mkdirSync } = await import(/* webpackIgnore: true */ "node:fs" as string);
      const path = await import(/* webpackIgnore: true */ "node:path" as string);
      const file =
        process.env.DATABASE_FILE ||
        path.join(process.cwd(), "data", "app.db");
      mkdirSync(path.dirname(file), { recursive: true });
      const db = new DatabaseSync(file);
      db.exec("PRAGMA journal_mode = WAL");
      return db;
    })();
  }
  const dbPromise: Promise<any> = g.__ccSqlite;
  return {
    async all(sql, params = []) {
      const db = await dbPromise;
      return db.prepare(sql).all(...params);
    },
    async get(sql, params = []) {
      const db = await dbPromise;
      return (db.prepare(sql).get(...params) as any) ?? undefined;
    },
    async run(sql, params = []) {
      const db = await dbPromise;
      db.prepare(sql).run(...params);
    },
  };
}

async function d1Binding(): Promise<any | undefined> {
  try {
    const mod: any = await import("@opennextjs/cloudflare");
    const ctx: any = await mod.getCloudflareContext({ async: true });
    return ctx?.env?.DB;
  } catch {
    // Not on Workers (or no binding): fall back to SQLite.
    return undefined;
  }
}

function d1Driver(db: any): Driver {
  return {
    async all(sql, params = []) {
      const res = await db.prepare(sql).bind(...params).all();
      return res?.results ?? [];
    },
    async get(sql, params = []) {
      const row = await db.prepare(sql).bind(...params).first();
      return row ?? undefined;
    },
    async run(sql, params = []) {
      await db.prepare(sql).bind(...params).run();
    },
  };
}

let driverPromise: Promise<Driver> | undefined;
let readyPromise: Promise<Driver> | undefined;

/** Columns added after the first release; a failure means it already exists. */
const ADDED_COLUMNS: { table: string; column: string; ddl: string }[] = [
  { table: "users", column: "free_answers_used", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "users", column: "unlimited", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "users", column: "extra_seconds", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "users", column: "billing_email_token", ddl: "TEXT" },
  { table: "users", column: "renewal_stopped", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "call_sessions", column: "answers_used", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "call_sessions", column: "model", ddl: "TEXT" },
  { table: "call_sessions", column: "language", ddl: "TEXT" },
  { table: "call_sessions", column: "notes", ddl: "TEXT NOT NULL DEFAULT ''" },
];

/** One-time schema creation, per isolate. */
function connect(): Promise<Driver> {
  if (readyPromise) return readyPromise;
  readyPromise = (async () => {
    const d1 = await d1Binding();
    const driver = d1 ? d1Driver(d1) : sqliteDriver();
    for (const statement of SCHEMA) {
      await driver.run(statement);
    }
    for (const entry of ADDED_COLUMNS) {
      // Plain ADD COLUMN in a try/catch: D1 refuses pragma_table_info with a
      // bound argument, and re-adding an existing column is the only error.
      try {
        await driver.run(
          `ALTER TABLE ${entry.table} ADD COLUMN ${entry.column} ${entry.ddl}`,
        );
      } catch {
        /* the column is already there */
      }
    }
    return driver;
  })();
  readyPromise.catch(() => {
    readyPromise = undefined;
  });
  return readyPromise;
}

function db(): Promise<Driver> {
  if (!driverPromise) driverPromise = connect();
  return driverPromise;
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
  /** Purchased top-up seconds (credit packs). */
  extra_seconds: number;
  /** Paystack email token, needed to stop a subscription from renewing. */
  billing_email_token: string | null;
  /** 1 when the customer stopped renewal: access lasts to the period end. */
  renewal_stopped: number;
};

/** Persists the unlimited flag the first time an allowlisted account is seen. */
async function applyUnlimited(user: User): Promise<User> {
  if (user.unlimited || !isUnlimitedEmail(user.email)) return user;
  const d = await db();
  await d.run("UPDATE users SET unlimited = 1 WHERE id = ?", [user.id]);
  return { ...user, unlimited: 1 };
}

export async function setUserPassword(userId: string, passwordHash: string) {
  const d = await db();
  await d.run("UPDATE users SET password_hash = ? WHERE id = ?", [
    passwordHash,
    userId,
  ]);
}

export async function getUserByEmail(email: string): Promise<User | undefined> {
  const d = await db();
  const row = await d.get<User>("SELECT * FROM users WHERE email = ?", [
    email.trim().toLowerCase(),
  ]);
  return row ? applyUnlimited(row) : undefined;
}

export async function getUser(id: string): Promise<User | undefined> {
  const d = await db();
  const row = await d.get<User>("SELECT * FROM users WHERE id = ?", [id]);
  return row ? applyUnlimited(row) : undefined;
}

export async function createUser(
  email: string,
  passwordHash: string,
): Promise<User> {
  const id = randomUUID();
  const d = await db();
  await d.run(
    "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
    [id, email.trim().toLowerCase(), passwordHash, Date.now()],
  );
  return (await getUser(id))!;
}

/* --------------------------------------------------------- auth sessions */

export async function createAuthSession(
  userId: string,
  days = 30,
): Promise<string> {
  const token = randomUUID() + randomUUID();
  const d = await db();
  await d.run(
    "INSERT INTO auth_sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
    [token, userId, Date.now() + days * 86400_000],
  );
  return token;
}

export async function userForToken(
  token: string | undefined,
): Promise<User | undefined> {
  if (!token) return undefined;
  const d = await db();
  const row = await d.get<{ user_id: string; expires_at: number }>(
    "SELECT user_id, expires_at FROM auth_sessions WHERE token = ?",
    [token],
  );
  if (!row) return undefined;
  if (Number(row.expires_at) < Date.now()) {
    await d.run("DELETE FROM auth_sessions WHERE token = ?", [token]);
    return undefined;
  }
  return getUser(String(row.user_id));
}

export async function deleteAuthSession(token: string | undefined) {
  if (!token) return;
  const d = await db();
  await d.run("DELETE FROM auth_sessions WHERE token = ?", [token]);
}

/* ---------------------------------------------------------------- usage */

/** Rolls a paid subscription period forward when it has expired. */
async function rollPeriod(user: User): Promise<User> {
  if (user.plan === "free" || !user.period_ends_at) return user;
  if (Date.now() < user.period_ends_at) return user;
  const d = await db();
  // A stopped subscription drops to free when its paid period runs out.
  if (user.renewal_stopped) {
    await d.run(
      "UPDATE users SET plan = 'free', period_seconds_used = 0, period_ends_at = NULL, renewal_stopped = 0 WHERE id = ?",
      [user.id],
    );
    return (await getUser(user.id))!;
  }
  await d.run(
    "UPDATE users SET period_seconds_used = 0, period_ends_at = ? WHERE id = ?",
    [user.period_ends_at + periodMs(normalizePlan(user.plan)), user.id],
  );
  return (await getUser(user.id))!;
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
  /** Mock practice interviews are allowed on this plan. */
  canMock: boolean;
  /** Purchased top-up seconds (credit packs). */
  extraSeconds: number;
  /** Calls used out of the free allowance (0 on paid plans). */
  callsUsed: number;
  callsLimit: number | null;
  /** The customer stopped renewal; access runs out at periodEndsAt. */
  cancelPending: boolean;
  /** Billing is handled online, so the dashboard can offer cancel. */
  canManageBilling: boolean;
  /** The provider has sent what is needed to stop renewal (Stripe sub id, or Paystack code and email token). */
  cancelReady: boolean;
};

/** Stand-in allowance for unlimited accounts, so the budget shape stays numeric. */
export const UNLIMITED_SECONDS = 100 * 365 * 86400;

export async function budgetFor(userId: string): Promise<Budget> {
  const fresh = (await getUser(userId))!;
  const u = await rollPeriod(fresh);
  const planId = normalizePlan(u.plan);
  const plan = PLANS[planId];
  // Subscriptions are uncapped per month: only the per-call limit applies.
  const unlimited = !!u.unlimited || plan.unlimitedMinutes;
  const isFree = !unlimited && planId === "free";
  const extraSeconds = Number(u.extra_seconds || 0);
  const allowanceSeconds = unlimited
    ? UNLIMITED_SECONDS
    : minutesFor(planId) * 60 + extraSeconds;
  const usedSeconds = isFree ? u.free_seconds_used : u.period_seconds_used;
  return {
    plan: planId,
    planName: plan.name,
    allowanceSeconds,
    usedSeconds,
    remainingSeconds: unlimited
      ? UNLIMITED_SECONDS
      : Math.max(0, allowanceSeconds - usedSeconds),
    periodEndsAt: isFree ? null : (u.period_ends_at ?? null),
    isFree,
    unlimited,
    // Per-call limit follows the plan even when the minutes are uncapped:
    // Starter 20, Professional 30, Premium 40. Allowlisted accounts get the
    // longest call the product allows.
    sessionLimitSeconds:
      (u.unlimited ? PAID_SESSION_MINUTES : plan.sessionMinutes) * 60,
    canMock: !!u.unlimited || plan.mockInterviews,
    extraSeconds,
    callsUsed: isFree
      ? Math.min(
          FREE_CALLS,
          Math.ceil(
            u.free_seconds_used / Math.max(1, sessionMinutesFor("free") * 60),
          ),
        )
      : 0,
    callsLimit: isFree ? FREE_CALLS : null,
    cancelPending: !!u.renewal_stopped,
    canManageBilling: !isFree && !u.unlimited,
    // Paystack needs its subscription code and email token. Polar only needs
    // its subscription id (a UUID). (Paystack codes are SUB_….)
    cancelReady:
      (!!u.stripe_subscription_id && !!u.billing_email_token) ||
      (isPolarId(u.stripe_subscription_id) && !!process.env.POLAR_ACCESS_TOKEN),
  };
}

/**
 * Claims one suggested answer for a call. Free accounts get FREE_ANSWERS per
 * call (so every one of their free calls behaves the same); paid plans are
 * unlimited, bounded only by their minutes.
 */
export async function consumeAnswer(
  sessionId: string,
  userId: string,
): Promise<{ allowed: boolean; used: number; limit: number | null }> {
  const d = await db();
  const user = await rollPeriod((await getUser(userId))!);
  const session = await getCallSession(sessionId);
  const limit = user.plan === "free" && !user.unlimited ? FREE_ANSWERS : null;
  const used = session?.answers_used ?? 0;

  if (limit !== null && used >= limit) {
    return { allowed: false, used, limit };
  }
  await d.run(
    "UPDATE call_sessions SET answers_used = answers_used + 1 WHERE id = ?",
    [sessionId],
  );
  return { allowed: true, used: used + 1, limit };
}

export async function sessionAnswerQuota(
  sessionId: string,
  userId: string,
): Promise<{ used: number; limit: number | null }> {
  const user = await rollPeriod((await getUser(userId))!);
  const session = await getCallSession(sessionId);
  return {
    used: session?.answers_used ?? 0,
    limit: user.plan === "free" && !user.unlimited ? FREE_ANSWERS : null,
  };
}

async function addUsedSeconds(userId: string, seconds: number) {
  const d = await db();
  const u = await rollPeriod((await getUser(userId))!);
  if (u.unlimited) return; // nothing to meter against
  if (u.plan === "free") {
    await d.run(
      "UPDATE users SET free_seconds_used = free_seconds_used + ? WHERE id = ?",
      [seconds, userId],
    );
  } else {
    await d.run(
      "UPDATE users SET period_seconds_used = period_seconds_used + ? WHERE id = ?",
      [seconds, userId],
    );
  }
}

export async function setPlan(
  userId: string,
  plan: string,
  opts: { stripeCustomerId?: string; stripeSubscriptionId?: string } = {},
) {
  const d = await db();
  const now = Date.now();
  await d.run(
    `UPDATE users SET plan = ?, period_seconds_used = 0, period_ends_at = ?,
      stripe_customer_id = COALESCE(?, stripe_customer_id),
      stripe_subscription_id = COALESCE(?, stripe_subscription_id),
      renewal_stopped = 0
     WHERE id = ?`,
    [
      plan,
      plan === "free" ? null : now + periodMs(normalizePlan(plan)),
      opts.stripeCustomerId ?? null,
      opts.stripeSubscriptionId ?? null,
      userId,
    ],
  );
}

/** Saves what Paystack sends once: the subscription code and email token. */
export async function saveBillingSubscription(
  userId: string,
  input: { subscriptionId?: string; emailToken?: string },
) {
  if (!input.subscriptionId && !input.emailToken) return;
  const d = await db();
  await d.run(
    "UPDATE users SET stripe_subscription_id = COALESCE(?, stripe_subscription_id), billing_email_token = COALESCE(?, billing_email_token) WHERE id = ?",
    [input.subscriptionId ?? null, input.emailToken ?? null, userId],
  );
}

/** The customer turned renewal back on in Polar. */
export async function resumeRenewal(userId: string) {
  const d = await db();
  await d.run("UPDATE users SET renewal_stopped = 0 WHERE id = ?", [userId]);
}

/**
 * Stops future charges but keeps the paid period, so a customer who cancels
 * today still has what they paid for. An already expired period goes to free.
 */
export async function stopRenewal(userId: string) {
  const user = await getUser(userId);
  if (!user || user.plan === "free") return;
  const d = await db();
  if (user.period_ends_at && user.period_ends_at > Date.now()) {
    await d.run("UPDATE users SET renewal_stopped = 1 WHERE id = ?", [userId]);
    return;
  }
  await setPlan(userId, "free");
}

export async function userByStripeCustomer(
  customerId: string,
): Promise<User | undefined> {
  const d = await db();
  return d.get<User>("SELECT * FROM users WHERE stripe_customer_id = ?", [
    customerId,
  ]);
}

/**
 * Subscriptions are found by their id: Stripe `sub_...` or Paystack
 * `SUB_...`. Both live in stripe_subscription_id; the column name predates
 * Paystack.
 */
export async function userByStripeSubscription(
  subscriptionId: string,
): Promise<User | undefined> {
  const d = await db();
  return d.get<User>(
    "SELECT * FROM users WHERE stripe_subscription_id = ?",
    [subscriptionId],
  );
}

/** True the first time an event id is seen; false for a Stripe retry. */
export async function rememberStripeEvent(id: string): Promise<boolean> {
  const d = await db();
  const exists = await d.get("SELECT id FROM stripe_events WHERE id = ?", [id]);
  if (exists) return false;
  await d.run("INSERT INTO stripe_events (id, created_at) VALUES (?, ?)", [
    id,
    Date.now(),
  ]);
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
  /** Post-call summary written by the model, kept so it is written once. */
  notes: string;
};

export async function createCallSession(
  userId: string,
  input: {
    title: string;
    context: string;
    instructions: string;
    mode: string;
    model?: string;
    language?: string;
  },
): Promise<CallSession> {
  const id = randomUUID();
  const d = await db();
  await d.run(
    `INSERT INTO call_sessions (id, user_id, title, context, instructions, mode, model, language, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      userId,
      input.title.slice(0, 160),
      input.context.slice(0, 20000),
      input.instructions.slice(0, 4000),
      input.mode === "regular" || input.mode === "mock" ? input.mode : "interview",
      (input.model || "").slice(0, 80) || null,
      (input.language || "").slice(0, 40) || null,
      Date.now(),
    ],
  );
  return (await getCallSession(id))!;
}

export async function getCallSession(
  id: string,
): Promise<CallSession | undefined> {
  const d = await db();
  return d.get<CallSession>("SELECT * FROM call_sessions WHERE id = ?", [id]);
}

export async function listCallSessions(
  userId: string,
  limit = 20,
): Promise<CallSession[]> {
  const d = await db();
  return d.all<CallSession>(
    "SELECT * FROM call_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
    [userId, limit],
  );
}

export async function startCallSession(id: string): Promise<CallSession> {
  const d = await db();
  const now = Date.now();
  await d.run(
    `UPDATE call_sessions SET status = 'active', started_at = ?, last_tick_at = ?
     WHERE id = ? AND status = 'created'`,
    [now, now, id],
  );
  return (await getCallSession(id))!;
}

/** Charges the wall-clock seconds since the last tick to the account. */
async function meterSession(id: string): Promise<
  | {
      session: CallSession;
      budget: Budget;
    }
  | undefined
> {
  const d = await db();
  const session = await getCallSession(id);
  if (!session) return undefined;
  if (session.status !== "active") {
    return { session, budget: await budgetFor(session.user_id) };
  }

  const now = Date.now();
  const last = session.last_tick_at ?? session.started_at ?? now;
  const delta = Math.max(0, Math.min(Math.round((now - last) / 1000), 3600));

  if (delta > 0) {
    await addUsedSeconds(session.user_id, delta);
    await d.run(
      "UPDATE call_sessions SET seconds_used = seconds_used + ?, last_tick_at = ? WHERE id = ?",
      [delta, now, id],
    );
  } else {
    await d.run("UPDATE call_sessions SET last_tick_at = ? WHERE id = ?", [
      now,
      id,
    ]);
  }

  const fresh = (await getCallSession(id))!;
  return { session: fresh, budget: await budgetFor(session.user_id) };
}

/**
 * Server-authoritative metering. Every call adds the wall-clock time since the
 * last tick to the user's budget; when the budget is spent the session ends.
 */
export async function tickCallSession(id: string): Promise<
  | {
      session: CallSession;
      budget: Budget;
      limitReached?: "minutes" | "interview";
    }
  | undefined
> {
  const result = await meterSession(id);
  if (!result) return undefined;
  if (result.session.status !== "active") return result;

  const { budget, session } = result;
  const overPlanMinutes = budget.remainingSeconds <= 0;
  const overInterviewLimit = session.seconds_used >= budget.sessionLimitSeconds;
  if (!overPlanMinutes && !overInterviewLimit) return result;

  const d = await db();
  await d.run(
    `UPDATE call_sessions SET status = 'ended', ended_at = ?
     WHERE id = ? AND status = 'active'`,
    [Date.now(), id],
  );
  return {
    session: (await getCallSession(id))!,
    budget,
    limitReached: overInterviewLimit ? ("interview" as const) : ("minutes" as const),
  };
}

export async function endCallSession(id: string) {
  await meterSession(id);
  const d = await db();
  await d.run(
    `UPDATE call_sessions SET status = 'ended', ended_at = ?
     WHERE id = ? AND status != 'ended'`,
    [Date.now(), id],
  );
}

export type TranscriptLine = {
  at: number;
  text: string;
  /** Who said it, when the audio source tells us. */
  speaker?: "you" | "them";
};

export async function appendTranscript(
  id: string,
  text: string,
  speaker?: "you" | "them",
) {
  const session = await getCallSession(id);
  if (!session) return;
  const line = text.trim();
  if (!line) return;
  let lines: TranscriptLine[] = [];
  try {
    lines = JSON.parse(session.transcript || "[]");
  } catch {
    lines = [];
  }
  lines.push(speaker ? { at: Date.now(), text: line, speaker } : { at: Date.now(), text: line });
  const d = await db();
  await d.run("UPDATE call_sessions SET transcript = ? WHERE id = ?", [
    JSON.stringify(lines.slice(-500)),
    id,
  ]);
}

/** Post-call notes: written once, then read back on every visit. */
export async function saveSessionNotes(id: string, notes: string) {
  const d = await db();
  await d.run("UPDATE call_sessions SET notes = ? WHERE id = ?", [
    notes.slice(0, 20000),
    id,
  ]);
}

/** Model and language picked mid-call, so a reload keeps them. */
export async function updateSessionSettings(
  id: string,
  input: { model?: string; language?: string },
) {
  const d = await db();
  if (input.model !== undefined) {
    await d.run("UPDATE call_sessions SET model = ? WHERE id = ?", [
      input.model.slice(0, 80) || null,
      id,
    ]);
  }
  if (input.language !== undefined) {
    await d.run("UPDATE call_sessions SET language = ? WHERE id = ?", [
      input.language.slice(0, 40) || null,
      id,
    ]);
  }
}

/* --------------------------------------------------- document library */

export type UserDocument = {
  id: string;
  user_id: string;
  kind: string;
  name: string;
  text: string;
  chars: number;
  created_at: number;
};

/**
 * Two uploads are the same file when the words match, even if the file name
 * changed (a re-saved CV often gets " (1)" or a new date in its name).
 */
function docFingerprint(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Lists the library and drops older copies that share their text. */
export async function listDocuments(userId: string): Promise<UserDocument[]> {
  const d = await db();
  const rows = await d.all<UserDocument>(
    "SELECT * FROM user_documents WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
    [userId],
  );
  const seen = new Set<string>();
  const keep: UserDocument[] = [];
  for (const row of rows) {
    const key = `${row.kind}:${docFingerprint(row.text)}`;
    if (seen.has(key)) {
      await d.run("DELETE FROM user_documents WHERE user_id = ? AND id = ?", [
        userId,
        row.id,
      ]);
      continue;
    }
    seen.add(key);
    keep.push(row);
  }
  return keep;
}

/** Re-uploading the same file updates its entry instead of adding a copy. */
export async function addDocument(input: {
  userId: string;
  kind: string;
  name: string;
  text: string;
}): Promise<UserDocument> {
  const d = await db();
  const kind = input.kind === "document" ? "document" : "resume";
  const name = input.name.slice(0, 200);
  const text = input.text.slice(0, 20000);
  const rows = await d.all<UserDocument>(
    "SELECT * FROM user_documents WHERE user_id = ? AND kind = ? ORDER BY created_at DESC",
    [input.userId, kind],
  );
  const wanted = docFingerprint(text);
  const existing =
    rows.find((r) => docFingerprint(r.text) === wanted) ??
    rows.find((r) => r.name === name);
  if (existing) {
    await d.run(
      "UPDATE user_documents SET name = ?, text = ?, chars = ?, created_at = ? WHERE id = ?",
      [name, text, text.length, Date.now(), existing.id],
    );
    // Copies of the same text from earlier uploads go away with it.
    for (const row of rows) {
      if (row.id !== existing.id && docFingerprint(row.text) === wanted) {
        await d.run("DELETE FROM user_documents WHERE user_id = ? AND id = ?", [
          input.userId,
          row.id,
        ]);
      }
    }
    return (await d.get<UserDocument>("SELECT * FROM user_documents WHERE id = ?", [
      existing.id,
    ]))!;
  }
  const doc: UserDocument = {
    id: randomUUID(),
    user_id: input.userId,
    kind,
    name,
    text,
    chars: text.length,
    created_at: Date.now(),
  };
  await d.run(
    `INSERT INTO user_documents (id, user_id, kind, name, text, chars, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [doc.id, doc.user_id, doc.kind, doc.name, doc.text, doc.chars, doc.created_at],
  );
  return doc;
}

export async function deleteDocument(userId: string, id: string) {
  const d = await db();
  await d.run("DELETE FROM user_documents WHERE user_id = ? AND id = ?", [
    userId,
    id,
  ]);
}

/* ---------------------------------------------------- answer timings */

export type AnswerTiming = {
  ttftMs: number | null;
  totalMs: number;
};

/** One row per generated answer: how long the first token took, and the whole reply. */
export async function recordAnswerTiming(input: {
  sessionId: string;
  userId: string;
  ttftMs: number | null;
  totalMs: number;
  provider: string;
  model: string;
  source: string;
  questionChars: number;
}) {
  const d = await db();
  await d.run(
    `INSERT INTO answer_metrics
      (id, session_id, user_id, created_at, ttft_ms, total_ms, provider, model, source, question_chars)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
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
    ],
  );
}

export async function answerTimingStats(sessionId: string): Promise<{
  count: number;
  avgTtftMs: number | null;
  avgTotalMs: number | null;
  last: AnswerTiming | null;
}> {
  const d = await db();
  const rows = await d.all<{ ttft_ms: number | null; total_ms: number }>(
    `SELECT ttft_ms, total_ms FROM answer_metrics
      WHERE session_id = ? ORDER BY created_at ASC`,
    [sessionId],
  );
  if (!rows.length) {
    return { count: 0, avgTtftMs: null, avgTotalMs: null, last: null };
  }
  const withTtft = rows.filter((r) => r.ttft_ms != null);
  const avg = (xs: number[]) =>
    Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
  const last = rows[rows.length - 1];
  return {
    count: rows.length,
    avgTtftMs: withTtft.length
      ? avg(withTtft.map((r) => r.ttft_ms as number))
      : null,
    avgTotalMs: avg(rows.map((r) => r.total_ms)),
    last: { ttftMs: last.ttft_ms, totalMs: last.total_ms },
  };
}

export async function readTranscript(id: string): Promise<TranscriptLine[]> {
  const session = await getCallSession(id);
  if (!session) return [];
  try {
    return JSON.parse(session.transcript || "[]");
  } catch {
    return [];
  }
}

/* ---------------------------------------------------- session answers */

export type SessionAnswer = {
  id: string;
  session_id: string;
  user_id: string;
  question: string;
  answer: string;
  source: string;
  provider: string | null;
  model: string | null;
  created_at: number;
};

export async function saveSessionAnswer(input: {
  sessionId: string;
  userId: string;
  question: string;
  answer: string;
  source?: string;
  provider?: string;
  model?: string;
}): Promise<SessionAnswer> {
  const d = await db();
  const id = randomUUID();
  const now = Date.now();
  await d.run(
    `INSERT INTO session_answers (id, session_id, user_id, question, answer, source, provider, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.sessionId,
      input.userId,
      input.question.slice(0, 4000),
      input.answer.slice(0, 20000),
      input.source || "manual",
      input.provider || null,
      input.model || null,
      now,
    ],
  );
  return {
    id,
    session_id: input.sessionId,
    user_id: input.userId,
    question: input.question.slice(0, 4000),
    answer: input.answer.slice(0, 20000),
    source: input.source || "manual",
    provider: input.provider || null,
    model: input.model || null,
    created_at: now,
  };
}

export async function listSessionAnswers(
  sessionId: string,
): Promise<SessionAnswer[]> {
  const d = await db();
  return d.all<SessionAnswer>(
    `SELECT * FROM session_answers WHERE session_id = ? ORDER BY created_at ASC`,
    [sessionId],
  );
}

/** Deletes one call: its answers, timings and the session row. */
export async function deleteCallSession(userId: string, id: string) {
  const d = await db();
  await d.run("DELETE FROM session_answers WHERE user_id = ? AND session_id = ?", [
    userId,
    id,
  ]);
  await d.run("DELETE FROM answer_metrics WHERE user_id = ? AND session_id = ?", [
    userId,
    id,
  ]);
  await d.run("DELETE FROM call_sessions WHERE user_id = ? AND id = ?", [
    userId,
    id,
  ]);
}

/** Deletes the account and everything tied to it. */
export async function deleteAccount(userId: string) {
  const d = await db();
  await d.run("DELETE FROM session_answers WHERE user_id = ?", [userId]);
  await d.run("DELETE FROM answer_metrics WHERE user_id = ?", [userId]);
  await d.run("DELETE FROM call_sessions WHERE user_id = ?", [userId]);
  await d.run("DELETE FROM user_documents WHERE user_id = ?", [userId]);
  await d.run("DELETE FROM auth_sessions WHERE user_id = ?", [userId]);
  await d.run("DELETE FROM users WHERE id = ?", [userId]);
}

/* ---------------------------------------------------- credit packs */

export async function grantExtraSeconds(userId: string, seconds: number) {
  const d = await db();
  await d.run(
    "UPDATE users SET extra_seconds = extra_seconds + ? WHERE id = ?",
    [seconds, userId],
  );
}
