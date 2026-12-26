"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  PLANS,
  formatPrice,
  normalizePlan,
  planPrice,
  type PlanId,
} from "@/lib/plans";
import { useCurrency } from "./CurrencyProvider";

/**
 * Shows the plan the account is on, with the price that was paid for it.
 *
 * The payment provider answers the browser before its webhook reaches us, so for a few
 * seconds after checkout the account still looks free. This card says the
 * payment is being applied and checks again every few seconds until the plan
 * lands, then refreshes the page so the whole dashboard agrees.
 */
export default function PlanStatus({ budget }: { budget: any }) {
  const router = useRouter();
  const currency = useCurrency();
  const [live, setLive] = useState<any>(budget);
  const [upgraded, setUpgraded] = useState(false);
  const [requested, setRequested] = useState<PlanId | null>(null);
  const [toppedUp, setToppedUp] = useState(false);
  const [checks, setChecks] = useState(0);

  // Read the return markers here instead of useSearchParams, so the dashboard
  // stays a plain server-rendered page.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("upgraded") === "1") {
      setUpgraded(true);
      const plan = params.get("plan");
      if (plan) setRequested(normalizePlan(plan));
    }
    if (params.get("toppedup") === "1") setToppedUp(true);
  }, []);

  useEffect(() => {
    setLive(budget);
  }, [budget]);

  // Wait for the webhook while the account is still free.
  useEffect(() => {
    if (!upgraded || !live.isFree) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      setChecks(tries);
      try {
        const res = await fetch("/api/me", { cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          if (json?.budget && !json.budget.isFree) {
            setLive(json.budget);
            clearInterval(timer);
            router.refresh();
            return;
          }
        }
      } catch {
        /* offline for a moment: keep trying */
      }
      if (tries >= 40) clearInterval(timer); // ~2 minutes
    }, 3000);
    return () => clearInterval(timer);
  }, [upgraded, live.isFree, router]);

  const planId = normalizePlan(live.plan);
  const plan = PLANS[planId];
  // A paid plan is uncapped per month, so `unlimited` alone cannot tell the
  // allowlisted account (plan "free", no cap) from a paying customer.
  const paid = planId !== "free";
  const ends = live.periodEndsAt
    ? new Date(live.periodEndsAt).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  if (upgraded && live.isFree) {
    const wanted = requested && requested !== "free" ? PLANS[requested] : null;
    return (
      <div className="card" style={{ marginBottom: 16, padding: "14px 16px" }}>
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <span className="pill pill-warn">Applying payment</span>
          <strong style={{ fontSize: 15 }}>
            {wanted
              ? `You paid for ${wanted.name} — ${formatPrice(planPrice(wanted, currency), currency)}${wanted.priceNote}`
              : "You paid"}
          </strong>
        </div>
        <p className="small muted" style={{ margin: "8px 0 0" }}>
          Your plan switches on as soon as the payment is confirmed. This
          page checks again every few seconds; you can keep it open.
          {checks >= 40
            ? " It is taking longer than usual. Your payment is safe, and your plan will appear here. If it does not, contact support with your receipt."
            : ""}
        </p>
      </div>
    );
  }

  return (
    <div className="card" style={{ marginBottom: 16, padding: "12px 16px" }}>
      <div
        className="row"
        style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}
      >
        <span className="small muted" style={{ minWidth: 62 }}>
          Your plan
        </span>
        <strong style={{ fontSize: 15 }}>
          {paid
            ? `${plan.name} — ${formatPrice(planPrice(plan, currency), currency)}${plan.priceNote}`
            : live.unlimited
              ? "Unlimited"
              : "Free"}
        </strong>
        {paid ? (
          <span className={live.cancelPending ? "pill pill-warn" : "pill pill-live"}>
            {live.cancelPending ? `Ends ${ends ?? ""}` : `Active until ${ends ?? ""}`}
          </span>
        ) : null}
        {toppedUp && live.extraSeconds > 0 ? (
          <span className="pill pill-live">
            {Math.round(live.extraSeconds / 60)} minutes added
          </span>
        ) : null}
        <div className="spacer" />
        <Link href="/pricing" className="btn" style={{ minHeight: 34, fontSize: 13 }}>
          {live.isFree ? "See plans" : "Change plan"}
        </Link>
      </div>
      <p className="small muted" style={{ margin: "6px 0 0" }}>
        {paid
          ? `Unlimited calls, up to ${Math.round(live.sessionLimitSeconds / 60)} minutes each, for ${
              plan.periodDays
            } ${plan.periodDays === 1 ? "day" : "days"} from the payment date.`
          : live.unlimited
            ? `${Math.round(live.sessionLimitSeconds / 60)} minutes per call, no monthly cap.`
            : `${live.callsUsed} of ${live.callsLimit ?? 2} free calls used, ${Math.floor(
                live.remainingSeconds / 60,
              )} minutes left.`}
      </p>
      {toppedUp && live.extraSeconds === 0 ? (
        <p className="small muted" style={{ margin: "6px 0 0" }}>
          Your top-up is being applied. It shows here when the payment is confirmed.
        </p>
      ) : null}
    </div>
  );
}
