"use client";

import Link from "next/link";
import {
  FREE_SESSION_MINUTES,
  FREE_TRIALS,
  PAID_PLANS,
  PLANS,
  priceLabel,
} from "@/lib/plans";
import UpgradeButtons from "./UpgradeButtons";

/**
 * The three paid plans side by side: Starter by the day, Professional by the
 * week, Premium by the month. The free trial is the line under the cards, so
 * the price next to each plan is the only number to compare.
 */
export default function PricingSection({
  loggedIn,
  compact = false,
}: {
  loggedIn: boolean;
  compact?: boolean;
}) {
  const free = PLANS.free;

  return (
    <div>
      <p className="small muted" style={{ marginTop: 0, marginBottom: 14 }}>
        Each plan adds to the one below it: Starter has 20-minute calls,
        Professional has 30-minute calls and mock interviews, and Premium has
        40-minute calls and priority support.
      </p>
      <div className="pricing-grid pricing-grid-3 stagger">
        {PAID_PLANS.map((plan) => {
          const featured = plan.id === "monthly";
          return (
            <div
              key={plan.id}
              data-reveal=""
              className={featured ? "card pricing-card featured" : "card pricing-card"}
            >
              <div className="pricing-card-head">
                <div>
                  <h3>{plan.name}</h3>
                  <span className="small muted">{plan.tagline}</span>
                </div>
                {featured ? <span className="pill pill-live">Best value</span> : null}
              </div>

              <div className="price">
                {priceLabel(plan.priceNgn)}
                <small>{plan.priceNote}</small>
              </div>
              <p className="small" style={{ marginTop: 6 }}>
                {plan.blurb}
              </p>

              <ul className="checks">
                {plan.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>

              <div className="pricing-card-cta">
                {loggedIn ? (
                  <UpgradeButtons
                    plan={plan.id}
                    price={plan.priceNgn}
                    label={`Get ${plan.name} — ${priceLabel(plan.priceNgn)}${plan.priceNote}`}
                  />
                ) : (
                  <Link href="/signup" className="btn btn-primary btn-block">
                    Create account to subscribe
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <p className="small muted" style={{ marginTop: 14 }}>
        Start free: {FREE_TRIALS} calls of {FREE_SESSION_MINUTES} minutes, no card.
        Paid plans run through Paystack and renew each day, week or month until
        you stop them; access stays on until the paid period ends.
      </p>

      {!compact ? (
        <p className="small muted" style={{ margin: "6px 0 0" }}>
          Free plan also included: {free.minutes} minutes in total, live
          transcript, auto answers and notes after each call.
        </p>
      ) : null}
    </div>
  );
}
