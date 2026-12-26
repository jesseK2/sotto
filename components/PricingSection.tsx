"use client";

import Link from "next/link";
import {
  FREE_SESSION_MINUTES,
  FREE_TRIALS,
  PAID_PLANS,
  PLANS,
  formatPrice,
  planBlurb,
  planPrice,
} from "@/lib/plans";
import UpgradeButtons from "./UpgradeButtons";
import { useCurrency } from "./CurrencyProvider";

/**
 * The three paid plans side by side: Starter by the day, Professional by the
 * week, Premium by the month. The free trial is the line under the cards, so
 * the price next to each plan is the only number to compare. Prices show in
 * naira for visitors in Nigeria and in US dollars for visitors elsewhere; a
 * visitor only ever sees one currency.
 */
export default function PricingSection({
  loggedIn,
  compact = false,
}: {
  loggedIn: boolean;
  compact?: boolean;
}) {
  const free = PLANS.free;
  const currency = useCurrency();

  return (
    <div>
      <p className="small muted" style={{ marginTop: 0, marginBottom: 14 }}>
        Each plan adds to the one below it: Starter has 20-minute calls,
        Professional has 30-minute calls and mock interviews, and Premium has
        40-minute calls and priority support. Prices are in{" "}
        {currency === "USD" ? "US dollars." : "naira."}
      </p>
      <div className="pricing-grid pricing-grid-3 stagger">
        {PAID_PLANS.map((plan) => {
          const featured = plan.id === "monthly";
          const price = planPrice(plan, currency);
          const shown = formatPrice(price, currency);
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
                {shown}
                <small>{plan.priceNote}</small>
              </div>
              <p className="small" style={{ marginTop: 6 }}>
                {planBlurb(plan, currency)}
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
                    currency={currency}
                    label={`Get ${plan.name} — ${shown}${plan.priceNote}`}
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
        Start free: {FREE_TRIALS} calls of {FREE_SESSION_MINUTES} minutes, no card.{" "}
        {currency === "USD"
          ? "Paid plans are charged in US dollars by card through Stripe and renew each day, week or month until you stop them; access stays on until the paid period ends."
          : "Paid plans run through Paystack and renew each day, week or month until you stop them; access stays on until the paid period ends."}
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
