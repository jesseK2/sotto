"use client";

import { useState } from "react";

/** Stops the next Paystack charge; the plan stays on until the period ends. */
export default function CancelRenewal() {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function go() {
    if (!window.confirm("Stop the next charge? You keep access until the paid period ends.")) {
      return;
    }
    setBusy(true);
    setMsg("");
    const res = await fetch("/api/billing/cancel", { method: "POST" });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(json.message || json.error || "Could not stop the renewal.");
      return;
    }
    location.reload();
  }

  return (
    <div>
      <button
        className="btn btn-ghost"
        style={{ width: "100%", marginTop: 8, fontSize: 12, minHeight: 32 }}
        onClick={go}
        disabled={busy}
      >
        {busy ? "Stopping…" : "Cancel renewal"}
      </button>
      {msg ? (
        <p className="error" style={{ margin: "8px 0 0", fontSize: 12 }}>
          {msg}
        </p>
      ) : null}
    </div>
  );
}
