"use client";

import { useState } from "react";

export default function ManageBilling({ label }: { label?: string }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function go() {
    setBusy(true);
    setMsg("");
    const res = await fetch("/api/billing/portal", { method: "POST" });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(json.message || json.error || "Could not open the billing portal.");
      return;
    }
    location.href = json.url;
  }

  return (
    <div>
      <button className="btn" onClick={go} disabled={busy}>
        {busy ? "Opening…" : (label ?? "Manage billing")}
      </button>
      {msg ? (
        <p className="error" style={{ margin: "10px 0 0" }}>
          {msg}
        </p>
      ) : null}
    </div>
  );
}
