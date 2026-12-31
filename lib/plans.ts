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

export type PlanId = "free" | "daily" | "weekly" | "monthly";

/** Free plan: this many calls, each capped at this many minutes. */
export const FREE_TRIALS = 2;
export const FREE_SESSION_MINUTES = 11;

/** Longest single call on a paid plan, in minutes. */
export const PAID_SESSION_MINUTES = 40;

/** Kept for the budget maths, which counts free usage in call-sized chunks. */
export const FREE_CALLS = FREE_TRIALS;

/** Prices are shown in Naira by default. */
export const CURRENCY = "₦";

/**
 * Which money prices are shown in. Naira for Nigeria (Paystack), US dollars
 * for the rest of the world (Polar). The visitor's country picks one.
 */
export type Currency = "NGN" | "USD";

export function isCurrency(value: unknown): value is Currency {
  return value === "NGN" || value === "USD";
}

export type Plan = {
  id: PlanId;
  name: string;
  /** One short line that says who the plan is for. */
  tagline: string;
  priceNgn: number;
  /** Price in US dollars for buyers outside Nigeria. */
  priceUsd: number;
  /** Billing period the price above covers. */
  period: "trial" | "day" | "week" | "month";
  /** Length of one paid period, in days. Drives the usage reset. */
  periodDays: number;
  /** What the price is "per", e.g. "/week". Empty on the free plan. */
  priceNote: string;
  /** Seconds of call time. Subscriptions are uncapped, so this is the trial. */
  minutes: number;
  /** Longest single call this plan allows. Enforced by budgetFor(). */
  sessionMinutes: number;
  /** Subscriptions: no monthly minute cap. */
  unlimitedMinutes: boolean;
  /** Mock practice interviews. Enforced by POST /api/session. */
  mockInterviews: boolean;
  blurb: string;
  /** Same line with dollar amounts, for buyers outside Nigeria. */
  blurbUsd: string;
  features: string[];
  /** Env vars holding the Stripe price id, first one wins. */
  stripeEnv: string[];
  /** Env vars holding a Stripe USD price id; optional, checkout can price inline. */
  stripeUsdEnv: string[];
  /** Env vars holding the Paystack plan code, first one wins. */
  paystackEnv: string[];
  /** Env vars holding the Polar product id for dollar payments, first one wins. */
  polarEnv: string[];
};

/**
 * One product, three steps up. Every plan is bigger than the one below it:
 * Starter ₦2,500 a day or $6 outside Nigeria (20-minute calls), Professional
 * ₦7,000 a week or $14.50 (30-minute calls and mock interviews), Premium
 * ₦15,000 a month or $30 (40-minute calls, mock interviews and priority
 * support). The price per day also falls as the period grows, so the month is
 * both the biggest and the cheapest way to buy a day of access.
 *
 * The app enforces the call limit (budgetFor in lib/db.ts) and the mock gate
 * (POST /api/session). Never add a line to a card unless the code allows that
 * plan to do it.
 */
const PROMPT_FEATURES = [
  "Live transcript of the other person, a second behind",
  "Full AI assistance: an answer drafted as they speak",
  "Résumé and job description analysis",
  "Technical and behavioural interview support",
];

const MOCK_FEATURE = "Mock practice interviews against an AI interviewer";

const NOTES_FEATURE = "Notes after every call, kept in your history";

const callsFeature = (minutes: number) =>
  `Unlimited calls, up to ${minutes} minutes each`;

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: "free",
    name: "Free",
    tagline: "Try it, no card",
    priceNgn: 0,
    priceUsd: 0,
    period: "trial",
    periodDays: 0,
    priceNote: "",
    minutes: FREE_TRIALS * FREE_SESSION_MINUTES,
    sessionMinutes: FREE_SESSION_MINUTES,
    unlimitedMinutes: false,
    mockInterviews: false,
    blurb: `${FREE_TRIALS} calls of up to ${FREE_SESSION_MINUTES} minutes. No card.`,
    blurbUsd: `${FREE_TRIALS} calls of up to ${FREE_SESSION_MINUTES} minutes. No card.`,
    features: [
      `${FREE_TRIALS} free calls, ${FREE_SESSION_MINUTES} minutes each`,
      `${FREE_TRIALS * FREE_SESSION_MINUTES} minutes in total`,
      "Live transcript",
      "Auto answers",
      "Résumé and job description grounding",
      "Notes written after each call",
      "No mock interviews — those start on Professional",
    ],
    stripeEnv: [],
    stripeUsdEnv: [],
    paystackEnv: [],
    polarEnv: [],
  },
  daily: {
    id: "daily",
    name: "Starter",
    tagline: "Daily plan",
    priceNgn: 2500,
    priceUsd: 6,
    period: "day",
    periodDays: 1,
    priceNote: "/day",
    minutes: 0,
    sessionMinutes: 20,
    unlimitedMinutes: true,
    mockInterviews: false,
    blurb: "One day, calls up to 20 minutes. For a single interview tomorrow.",
    blurbUsd: "One day, calls up to 20 minutes. For a single interview tomorrow.",
    features: [
      callsFeature(20),
      ...PROMPT_FEATURES,
      NOTES_FEATURE,
      "No mock interviews — they start on Professional",
    ],
    stripeEnv: ["STRIPE_PRICE_DAILY"],
    stripeUsdEnv: ["STRIPE_PRICE_DAILY_USD"],
    paystackEnv: ["PAYSTACK_PLAN_DAILY"],
    polarEnv: ["POLAR_PRODUCT_DAILY"],
  },
  weekly: {
    id: "weekly",
    name: "Professional",
    tagline: "Weekly plan",
    priceNgn: 7000,
    priceUsd: 14.5,
    period: "week",
    periodDays: 7,
    priceNote: "/week",
    minutes: 0,
    sessionMinutes: 30,
    unlimitedMinutes: true,
    mockInterviews: true,
    blurb:
      "A week, calls up to 30 minutes, plus mock interviews — ₦1,000 a day, less than half the day-pass price.",
    blurbUsd:
      "A week, calls up to 30 minutes, plus mock interviews — about $2 a day, less than a third of the day price.",
    features: [
      callsFeature(30),
      "10 minutes longer per call than Starter",
      ...PROMPT_FEATURES,
      MOCK_FEATURE,
      NOTES_FEATURE,
    ],
    stripeEnv: ["STRIPE_PRICE_WEEKLY"],
    stripeUsdEnv: ["STRIPE_PRICE_WEEKLY_USD"],
    paystackEnv: ["PAYSTACK_PLAN_WEEKLY"],
    polarEnv: ["POLAR_PRODUCT_WEEKLY"],
  },
  monthly: {
    id: "monthly",
    name: "Premium",
    tagline: "Monthly plan",
    priceNgn: 15000,
    priceUsd: 30,
    period: "month",
    periodDays: 30,
    priceNote: "/month",
    minutes: 0,
    sessionMinutes: PAID_SESSION_MINUTES,
    unlimitedMinutes: true,
    mockInterviews: true,
    blurb:
      "Everything, for 30 days: the longest calls, mock interviews and the lowest day rate — ₦500 a day.",
    blurbUsd:
      "Everything, for 30 days: the longest calls, mock interviews and the lowest day rate — $1 a day.",
    features: [
      callsFeature(PAID_SESSION_MINUTES),
      "The longest call of any plan — 10 minutes more than Professional",
      ...PROMPT_FEATURES,
      MOCK_FEATURE,
      NOTES_FEATURE,
      "Priority support — your messages answered first",
    ],
    stripeEnv: ["STRIPE_PRICE_MONTHLY", "STRIPE_PRICE_PRO"],
    stripeUsdEnv: ["STRIPE_PRICE_MONTHLY_USD"],
    paystackEnv: ["PAYSTACK_PLAN_MONTHLY"],
    polarEnv: ["POLAR_PRODUCT_MONTHLY"],
  },
};

export type PaidPlan = Plan & { id: Exclude<PlanId, "free"> };

export const PAID_PLANS = [PLANS.daily, PLANS.weekly, PLANS.monthly] as PaidPlan[];

/** Top-up minute packs for free-plan users who need a little more time. */
export type CreditPack = {
  id: string;
  name: string;
  minutes: number;
  priceNgn: number;
  /** Price in US dollars for buyers outside Nigeria. */
  priceUsd: number;
  /** Env vars holding the Stripe price id, first one wins. */
  stripeEnv: string[];
  /** Env vars holding the Polar product id for dollar payments, first one wins. */
  polarEnv: string[];
};

export const CREDIT_PACKS: CreditPack[] = [
  { id: "pack30", name: "30 minutes", minutes: 30, priceNgn: 800, priceUsd: 2, stripeEnv: ["STRIPE_PRICE_PACK_30"], polarEnv: ["POLAR_PRODUCT_PACK_30"] },
  { id: "pack60", name: "60 minutes", minutes: 60, priceNgn: 1400, priceUsd: 4, stripeEnv: ["STRIPE_PRICE_PACK_60"], polarEnv: ["POLAR_PRODUCT_PACK_60"] },
  { id: "pack120", name: "120 minutes", minutes: 120, priceNgn: 2500, priceUsd: 6, stripeEnv: ["STRIPE_PRICE_PACK_120"], polarEnv: ["POLAR_PRODUCT_PACK_120"] },
];

/** Length of one paid period in milliseconds, used to reset usage. */
export function periodMs(plan: PlanId): number {
  return PLANS[plan].periodDays * 86400_000;
}

/** Old subscriptions used "pro"/"max"/"yearly"; keep them working. */
export function normalizePlan(plan: string | null | undefined): PlanId {
  if (plan === "daily" || plan === "weekly" || plan === "monthly") return plan;
  if (plan === "pro" || plan === "max" || plan === "yearly") return "monthly";
  return "free";
}

export function isPaidPlanId(value: unknown): value is Exclude<PlanId, "free"> {
  return value === "daily" || value === "weekly" || value === "monthly";
}

export function minutesFor(plan: string): number {
  return PLANS[normalizePlan(plan)].minutes;
}

export function sessionMinutesFor(plan: string): number {
  return PLANS[normalizePlan(plan)].sessionMinutes;
}

/** Mock practice interviews start on Professional. */
export function mockAllowedFor(plan: string): boolean {
  return PLANS[normalizePlan(plan)].mockInterviews;
}

export function planNameFor(plan: string): string {
  return PLANS[normalizePlan(plan)].name;
}

/** "₦1,500" for whole naira, "₦1,500.50" when kobo matter. */
export function priceLabel(amount: number): string {
  const whole = Number.isInteger(amount);
  const [head, tail] = (whole ? String(amount) : amount.toFixed(2)).split(".");
  const grouped = head.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${CURRENCY}${grouped}${tail ? `.${tail}` : ""}`;
}

/** "$6" for whole dollars, "$14.50" when cents matter. */
export function usdLabel(amount: number): string {
  const whole = Number.isInteger(amount);
  const [head, tail] = (whole ? String(amount) : amount.toFixed(2)).split(".");
  const grouped = head.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${grouped}${tail ? `.${tail}` : ""}`;
}

/** Formats an amount in the chosen currency: ₦2,500 or $6. */
export function formatPrice(amount: number, currency: Currency): string {
  return currency === "USD" ? usdLabel(amount) : priceLabel(amount);
}

/** What one plan costs in the chosen currency. */
export function planPrice(plan: Plan, currency: Currency): number {
  return currency === "USD" ? plan.priceUsd : plan.priceNgn;
}

/** The plan blurb with amounts that match the chosen currency. */
export function planBlurb(plan: Plan, currency: Currency): string {
  return currency === "USD" ? plan.blurbUsd : plan.blurb;
}

/** What one minute pack costs in the chosen currency. */
export function packPrice(pack: CreditPack, currency: Currency): number {
  return currency === "USD" ? pack.priceUsd : pack.priceNgn;
}

/** What one plan costs per day of access, for the small print. */
export function perDay(plan: Plan, currency: Currency = "NGN"): number {
  const price = planPrice(plan, currency);
  return plan.periodDays > 0 ? Math.round(price / plan.periodDays) : 0;
}

/** Cheapest advertised entry point, shown in the nav and hero. */
export const FROM_PRICE = PLANS.daily.priceNgn;
