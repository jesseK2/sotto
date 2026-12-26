"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import ThemeToggle from "./ThemeToggle";

export default function ForgotPasswordForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/forgot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Something went wrong.");
      return;
    }
    setDone(true);
  }

  return (
    <main className="wrap" style={{ maxWidth: 460, paddingTop: 60 }}>
      <div className="row" style={{ marginBottom: 28 }}>
        <Link href="/" className="brand">
          <img className="brand-mark" src="/sotto-mark.png" alt="" width={20} height={20} />
          Sotto
        </Link>
        <div className="spacer" />
        <ThemeToggle />
      </div>
      <div className="card" style={{ marginTop: 24 }}>
        <h2>Reset your password</h2>
        <p className="small">
          No email service is configured, so this sets a new password directly
          for your account. Enter your email and choose a new password.
        </p>
        {done ? (
          <div style={{ marginTop: 16 }}>
            <div className="notice">
              Password updated. You can now sign in with your new password.
            </div>
            <button
              className="btn btn-primary"
              style={{ width: "100%", marginTop: 16 }}
              onClick={() => router.push("/login")}
            >
              Back to sign in
            </button>
          </div>
        ) : (
          <form onSubmit={submit} style={{ marginTop: 16 }}>
            {error ? <div className="error">{error}</div> : null}
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </label>
            <label className="field">
              <span>New password</span>
              <div style={{ position: "relative" }}>
                <input
                  type={show ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  style={{ paddingRight: 46 }}
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? "Hide password" : "Show password"}
                  style={{
                    position: "absolute",
                    right: 8,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "none",
                    border: "none",
                    color: "var(--muted)",
                    cursor: "pointer",
                    fontSize: 13,
                    padding: "4px 6px",
                  }}
                >
                  {show ? "Hide" : "Show"}
                </button>
              </div>
            </label>
            <button className="btn btn-primary" style={{ width: "100%" }} disabled={busy}>
              {busy ? "Updating…" : "Reset password"}
            </button>
          </form>
        )}
        <p className="small" style={{ marginTop: 16, marginBottom: 0 }}>
          Remembered it? <Link href="/login">Sign in</Link>
        </p>
      </div>
    </main>
  );
}