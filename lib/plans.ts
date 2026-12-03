/**
 * Accounts with unrestricted access: no monthly cap, no per-call cap on
 * suggested answers, 40 minutes per call. Matched by email, case-insensitively.
 * Add more addresses with the UNLIMITED_EMAILS env var (comma separated).
 */
export const UNLIMITED_EMAILS = ["pozoude@gmail.com"];

export function isUnlimitedEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const wanted = email.trim().toLowerCase();
  const extra = (process.env.UNLIMITED_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return [...UNLIMITED_EMAILS, ...extra].includes(wanted);
}

export type PlanId = "free" | "pro" | "max";

/** Longest single call per plan, in minutes. */
export const FREE_SESSION_MINUTES = 20;
export const PAID_SESSION_MINUTES = 40;

/** Free accounts get this many calls of up to FREE_SESSION_MINUTES each. */
export const FREE_CALLS = 20;

export type Plan = {
  id: PlanId;
  name: string;
  priceUsd: number;
  /** Call minutes included. For the free plan this is a one-off trial budget. */
  minutes: number;
  /** Longest single interview/call this plan allows. */
  sessionMinutes: number;
  blurb: string;
  features: string[];
};

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: "free",
    name: "Free",
    priceUsd: 0,
    minutes: FREE_CALLS * FREE_SESSION_MINUTES,
    sessionMinutes: FREE_SESSION_MINUTES,
    blurb: `${FREE_SESSION_MINUTES} minutes per call, up to ${FREE_CALLS} calls. No card.`,
    features: [
      "Live transcript",
      "Suggested answers",
      `${FREE_SESSION_MINUTES} minutes per call`,
      `${FREE_CALLS} free calls (${FREE_CALLS * FREE_SESSION_MINUTES} minutes)`,
    ],
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceUsd: 9,
    minutes: 600,
    sessionMinutes: PAID_SESSION_MINUTES,
    blurb: `10 hours a month, ${PAID_SESSION_MINUTES} minutes per interview.`,
    features: [
      "Live transcript",
      "Suggested answers + coding hints",
      `${PAID_SESSION_MINUTES} minutes per interview`,
      "600 minutes / month (~15 interviews)",
      "Session history & transcripts",
    ],
  },
  max: {
    id: "max",
    name: "Max",
    priceUsd: 19,
    minutes: 2000,
    sessionMinutes: PAID_SESSION_MINUTES,
    blurb: "33 hours a month for heavy use or a full job search.",
    features: [
      "Everything in Pro",
      `${PAID_SESSION_MINUTES} minutes per interview`,
      "2,000 minutes / month (~50 interviews)",
      "Priority answer models",
      "Email support",
    ],
  },
};

export const PAID_PLANS: Plan[] = [PLANS.pro, PLANS.max];

export function minutesFor(plan: string): number {
  return (PLANS[plan as PlanId] ?? PLANS.free).minutes;
}

export function sessionMinutesFor(plan: string): number {
  return (PLANS[plan as PlanId] ?? PLANS.free).sessionMinutes;
}
