"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import ThemeToggle from "./ThemeToggle";
import { FREE_SESSION_MINUTES, FREE_TRIALS } from "@/lib/plans";

export default function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch(`/api/auth/${mode}`, {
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
    router.push("/dashboard");
    router.refresh();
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
        <h2>{mode === "signup" ? "Create your account" : "Welcome back"}</h2>
        <p className="small">
          {mode === "signup"
            ? `${FREE_TRIALS} free calls, ${FREE_SESSION_MINUTES} minutes each — no card needed.`
            : "Sign in to start a call session."}
        </p>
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
            <span>Password</span>
            <div style={{ position: "relative" }}>
              <input
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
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
          {mode === "login" ? (
            <div style={{ textAlign: "right", marginTop: -6, marginBottom: 12 }}>
              <Link href="/forgot-password" className="small">
                Forgot password?
              </Link>
            </div>
          ) : null}
          <button className="btn btn-primary" style={{ width: "100%" }} disabled={busy}>
            {busy ? "Working…" : mode === "signup" ? "Create account" : "Sign in"}
          </button>
        </form>
        <p className="small" style={{ marginTop: 16, marginBottom: 0 }}>
          {mode === "signup" ? (
            <>
              Already have an account? <Link href="/login">Sign in</Link>
            </>
          ) : (
            <>
              New here? <Link href="/signup">Start free</Link>
            </>
          )}
        </p>
      </div>
    </main>
  );
}
