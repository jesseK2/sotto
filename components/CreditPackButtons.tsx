"use client";

import { useState } from "react";
import { CREDIT_PACKS, formatPrice, packPrice } from "@/lib/plans";
import { useCurrency } from "./CurrencyProvider";

export default function CreditPackButtons() {
  const currency = useCurrency();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function go(packId: string) {
    setBusy(packId);
    setMsg("");
    const res = await fetch("/api/billing/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pack: packId }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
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

  return (
    <div>
      <div className="grid cols-3" style={{ gap: 12 }}>
        {CREDIT_PACKS.map((p) => (
          <div key={p.id} className="card" style={{ padding: 16 }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{p.name}</div>
            <div className="small muted" style={{ margin: "4px 0 10px" }}>
              {formatPrice(packPrice(p, currency), currency)} one-off · adds{" "}
              {p.minutes} minutes to your free plan
            </div>
            <button
              className="btn btn-primary"
              style={{ width: "100%" }}
              onClick={() => go(p.id)}
              disabled={busy === p.id}
            >
              {busy === p.id ? "Opening…" : `Buy ${p.name}`}
            </button>
          </div>
        ))}
      </div>
      {msg ? <p className="error" style={{ margin: "12px 0 0" }}>{msg}</p> : null}
    </div>
  );
}
