"use client";

import { useState } from "react";
import {
  PLANS,
  formatPrice,
  planPrice,
  type Currency,
  type PlanId,
} from "@/lib/plans";

export default function UpgradeButtons({
  plan,
  currency,
  label,
}: {
  plan: Exclude<PlanId, "free">;
  currency: Currency;
  label?: string;
}) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function go() {
    setBusy(true);
    setMsg("");
    const res = await fetch("/api/billing/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(
        json.message ||
          (res.status === 401
            ? "Create an account first, then come back."
            : json.error || "Could not start checkout."),
      );
      return;
    }
    location.href = json.url;
  }

  const fallback = `Subscribe — ${formatPrice(
    planPrice(PLANS[plan], currency),
    currency,
  )}${PLANS[plan].priceNote}`;

  return (
    <div>
      <button
        className="btn btn-primary"
        style={{ width: "100%" }}
        onClick={go}
        disabled={busy}
      >
        {busy ? "Opening checkout…" : (label ?? fallback)}
      </button>
      {msg ? (
        <p className="error" style={{ margin: "10px 0 0" }}>
          {msg}
        </p>
      ) : null}
    </div>
  );
}
