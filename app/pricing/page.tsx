import Link from "next/link";
import { cookies } from "next/headers";
import { userForToken } from "@/lib/db";
import { SESSION_COOKIE } from "@/lib/auth";
import { PLANS, PAID_PLANS } from "@/lib/plans";
import UpgradeButtons from "@/components/UpgradeButtons";
import ThemeToggle from "@/components/ThemeToggle";

export default async function PricingPage() {
  const jar = await cookies();
  const user = userForToken(jar.get(SESSION_COOKIE)?.value);
  const free = PLANS.free;

  return (
    <main className="wrap" style={{ paddingBottom: 70 }}>
      <nav className="nav">
        <Link href="/" className="brand">
          <span className="dot" /> Sotto
        </Link>
        <div className="nav-links">
          <ThemeToggle />
          <Link href={user ? "/dashboard" : "/signup"}>
            {user ? "Dashboard" : "Start free"}
          </Link>
        </div>
      </nav>

      <section style={{ padding: "48px 0 30px" }}>
        <span className="pill pill-live">
          {PLANS.pro.sessionMinutes} minutes per interview · from ${
            PLANS.pro.priceUsd
          }
        </span>
        <h1 style={{ fontSize: 36, marginTop: 14 }}>
          An interview's worth of help, at a fraction of the price
        </h1>
        <p>
          Every paid plan covers a full {PLANS.pro.sessionMinutes}-minute
          interview in one session, then refills monthly. Start free: 20 calls of
          up to {free.sessionMinutes} minutes, no card.
        </p>
      </section>

      <div className="grid cols-3">
        <div className="card">
          <span className="pill">Free</span>
          <div className="price" style={{ marginTop: 12 }}>
            $0
          </div>
          <p className="small" style={{ marginTop: 6 }}>
            {free.blurb}
          </p>
          <ul className="plain">
            {free.features.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <div style={{ marginTop: 18 }}>
            <Link
              href={user ? "/dashboard" : "/signup"}
              className="btn"
              style={{ width: "100%" }}
            >
              {user ? "Go to dashboard" : "Create account"}
            </Link>
          </div>
        </div>

        {PAID_PLANS.map((plan) => (
          <div className="card" key={plan.id}>
            <div className="row">
              <span className="pill pill-live">{plan.name}</span>
              <span className="pill">{plan.sessionMinutes} min / interview</span>
            </div>
            <div className="price" style={{ marginTop: 12 }}>
              ${plan.priceUsd}
              <small>/month</small>
            </div>
            <p className="small" style={{ marginTop: 6 }}>
              {plan.blurb}
            </p>
            <ul className="plain">
              {plan.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <div style={{ marginTop: 18 }}>
              {user ? (
                <UpgradeButtons
                  plan={plan.id as "pro" | "max"}
                  price={plan.priceUsd}
                />
              ) : (
                <Link
                  href="/signup"
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                >
                  Create account to subscribe
                </Link>
              )}
            </div>
          </div>
        ))}
      </div>

      <h2 style={{ fontSize: 22, marginTop: 44 }}>How that compares</h2>
      <p className="small">
        Interview copilots mostly sell minutes by subscription or by credit pack.
        The best-known one, Parakeet AI, lists an unlimited plan around
        €129.90/month and credit packs from about $29.50 for three hours.
      </p>
      <div className="compare">
        <div>What you get</div>
        <div>Sotto</div>
        <div>Parakeet AI (listed)</div>

        <div>Free try</div>
        <div className="ours">
          20 calls × {free.sessionMinutes} minutes
        </div>
        <div>10 sessions of 10 minutes</div>

        <div>Entry paid plan</div>
        <div className="ours">
          ${PLANS.pro.priceUsd}/mo · {PLANS.pro.minutes} minutes
        </div>
        <div>~$29.50 per 3 hours</div>

        <div>Top plan</div>
        <div className="ours">
          ${PLANS.max.priceUsd}/mo · {PLANS.max.minutes} minutes
        </div>
        <div>~€129.90/mo unlimited</div>

        <div>One interview</div>
        <div className="ours">
          Up to {PLANS.pro.sessionMinutes} minutes, included
        </div>
        <div>Billed by credit (~1 credit/hour)</div>

        <div>Cost of a {PLANS.pro.sessionMinutes}-minute interview</div>
        <div className="ours">
          ~$
          {(
            (PLANS.pro.priceUsd * PLANS.pro.sessionMinutes) /
            PLANS.pro.minutes
          ).toFixed(2)}{" "}
          on Pro
        </div>
        <div>~$6.50 on a credit pack</div>
      </div>
      <p className="small" style={{ marginTop: 12 }}>
        Competitor figures are the prices independent reviews reported in October
        2026; check their site before relying on them. Sotto pricing is what this
        deployment charges today.
      </p>

      <p className="small" style={{ marginTop: 26 }}>
        Paid plans cancel any time from Manage billing in your dashboard. Minutes
        do not roll over.
      </p>
    </main>
  );
}
