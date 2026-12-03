"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import ThemeToggle from "./ThemeToggle";
import NewSessionForm from "./NewSessionForm";

type Session = {
  id: string;
  title: string;
  status: string;
  minutes: number;
  createdAt: number;
  mode?: string;
};

type Resume = { name: string; text: string; chars: number; at: number };

export default function DashboardShell({
  user,
  budget,
  sessions,
}: {
  user: { email: string };
  budget: any;
  sessions: Session[];
}) {
  const [tab, setTab] = useState<"sessions" | "resumes" | "documents">(
    "sessions",
  );
  const [filter, setFilter] = useState<"all" | "interview" | "regular">("all");
  const [search, setSearch] = useState("");
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [documents, setDocuments] = useState<Resume[]>([]);

  useEffect(() => {
    try {
      setResumes(JSON.parse(localStorage.getItem("sotto.resumes") || "[]"));
      setDocuments(JSON.parse(localStorage.getItem("sotto.documents") || "[]"));
    } catch {}
  }, []);

  const filtered = sessions.filter((s) => {
    if (search.trim()) {
      const q = search.toLowerCase();
      if (!s.title.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const navItems: { key: any; label: string; icon: string }[] = [
    { key: "sessions", label: "Sessions", icon: "📞" },
    { key: "resumes", label: "Resumes", icon: "📄" },
    { key: "documents", label: "Docs", icon: "📁" },
  ];

  return (
    <div
      className="dashboard-shell"
      style={{
        display: "grid",
        gridTemplateColumns: "232px 1fr",
        minHeight: "100dvh",
      }}
    >
      {/* Mobile top bar */}
      <header className="mobile-topbar">
        <Link href="/" className="brand">
          <span className="dot" /> Sotto
        </Link>
        <div className="mobile-topbar-meta">
          <span className="small muted">
            {budget.unlimited
              ? "Unlimited"
              : `${Math.floor(budget.remainingSeconds / 60)} min`}
          </span>
        </div>
        <form action="/api/auth/logout" method="post" style={{ margin: 0 }}>
          <button
            className="btn"
            style={{ padding: "6px 10px", fontSize: 12 }}
            aria-label="Sign out"
          >
            Sign out
          </button>
        </form>
        <ThemeToggle />
      </header>

      {/* Sidebar (desktop) */}
      <aside className="dash-sidebar">
        <Link href="/" className="brand" style={{ marginBottom: 14 }}>
          <span className="dot" /> Sotto
        </Link>

        {navItems.map((n) => (
          <button
            key={n.key}
            onClick={() => setTab(n.key)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "9px 12px",
              borderRadius: 10,
              border: "none",
              background: tab === n.key ? "var(--hover)" : "transparent",
              color: tab === n.key ? "var(--text)" : "var(--muted)",
              cursor: "pointer",
              textAlign: "left",
              font: "inherit",
              fontSize: 14,
              fontWeight: tab === n.key ? 600 : 500,
            }}
          >
            <span>{n.icon}</span>
            {n.label === "Sessions"
              ? "Call Sessions"
              : n.label === "Docs"
                ? "Documents"
                : n.label}
          </button>
        ))}

        <Link
          href="/pricing"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "9px 12px",
            borderRadius: 10,
            color: "var(--muted)",
            fontSize: 14,
            fontWeight: 500,
          }}
        >
          <span>💳</span> Plans
        </Link>

        <div style={{ flex: 1 }} />

        <div
          style={{
            padding: "12px",
            borderRadius: 12,
            background: "var(--panel-2)",
            border: "1px solid var(--line)",
            marginBottom: 10,
          }}
        >
          <div className="small" style={{ fontWeight: 600, color: "var(--text)" }}>
            {budget.unlimited ? "Unlimited access" : `${budget.planName} plan`}
          </div>
          <div className="small muted" style={{ marginTop: 2 }}>
            {budget.unlimited
              ? "No monthly limit"
              : `${Math.floor(budget.remainingSeconds / 60)} min left`}
          </div>
          {budget.isFree ? (
            <Link
              href="/pricing"
              className="btn btn-primary"
              style={{ width: "100%", marginTop: 10, padding: "8px 12px", fontSize: 13 }}
            >
              Upgrade
            </Link>
          ) : null}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "8px 4px",
          }}
        >
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: "50%",
              background: "var(--accent)",
              color: "var(--accent-ink)",
              display: "grid",
              placeItems: "center",
              fontSize: 13,
              fontWeight: 700,
            }}
          >
            {user.email.charAt(0).toUpperCase()}
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              className="small"
              style={{
                fontWeight: 600,
                color: "var(--text)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {user.email.split("@")[0]}
            </div>
            <div
              className="small muted"
              style={{
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {user.email}
            </div>
          </div>
          <ThemeToggle />
        </div>

        <form action="/api/auth/logout" method="post">
          <button
            className="btn"
            style={{ width: "100%", padding: "8px 12px", fontSize: 13 }}
          >
            Sign out
          </button>
        </form>
      </aside>

      {/* Main */}
      <main className="dash-main">
        {/* Free tier banner */}
        {budget.isFree && !budget.unlimited ? (
          <div
            className="card"
            style={{
              marginBottom: 18,
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "14px 18px",
              flexWrap: "wrap",
            }}
          >
            <span className="pill pill-warn">
              {budget.callsUsed}/{budget.callsLimit} free calls used
            </span>
            <span className="small">
              {budget.remainingSeconds > 0
                ? `${Math.floor(budget.remainingSeconds / 60)} minutes left on your free plan.`
                : "No minutes left."}
            </span>
            <div className="spacer" />
            <Link href="/pricing" className="btn btn-primary" style={{ padding: "7px 14px", fontSize: 13 }}>
              Upgrade for full usage
            </Link>
          </div>
        ) : null}

        {tab === "sessions" ? (
          <>
            <div style={{ marginBottom: 20 }}>
              <NewSessionForm />
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                marginBottom: 16,
                flexWrap: "wrap",
              }}
            >
              <h2 style={{ fontSize: 22, margin: 0 }}>Call Sessions</h2>
              <span className="muted small">
                {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
              </span>
              <div className="spacer" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search sessions…"
                style={{ maxWidth: 260 }}
              />
            </div>

            <div className="row" style={{ marginBottom: 18, gap: 8 }}>
              {(["all", "interview", "regular"] as const).map((f) => (
                <button
                  key={f}
                  className={filter === f ? "btn btn-primary" : "btn"}
                  style={{ padding: "7px 14px", fontSize: 13 }}
                  onClick={() => setFilter(f)}
                >
                  {f === "all"
                    ? "All"
                    : f === "interview"
                      ? "Interview"
                      : "Regular"}
                </button>
              ))}
            </div>

            {filtered.length === 0 ? (
              <div className="card">
                <p className="small" style={{ margin: 0 }}>
                  No sessions yet. Create one to begin.
                </p>
              </div>
            ) : (
              <ul className="plain" style={{ marginTop: 0 }}>
                {filtered.map((s) => (
                  <li
                    key={s.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                    }}
                  >
                    <span>
                      {s.title}
                      <span className="muted small" style={{ marginLeft: 8 }}>
                        {new Date(s.createdAt).toLocaleDateString()} ·{" "}
                        {s.minutes} min
                      </span>
                    </span>
                    <span className={s.status === "active" ? "pill pill-live" : "pill"}>
                      {s.status}
                    </span>
                    <Link className="small" href={`/session?id=${s.id}`}>
                      open
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}

        {tab === "resumes" ? (
          <>
            <h2 style={{ fontSize: 22, marginBottom: 16 }}>Resumes</h2>
            {resumes.length === 0 ? (
              <div className="card">
                <p className="small" style={{ margin: 0 }}>
                  No resumes yet. Upload one in a new session and it will appear
                  here.
                </p>
              </div>
            ) : (
              <div className="grid" style={{ gap: 12 }}>
                {resumes.map((r, i) => (
                  <div key={i} className="card" style={{ padding: 16 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        marginBottom: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={{ fontSize: 18 }}>📄</span>
                      <strong style={{ fontSize: 14 }}>{r.name}</strong>
                      <span className="muted small">
                        {r.chars.toLocaleString()} chars ·{" "}
                        {new Date(r.at).toLocaleDateString()}
                      </span>
                    </div>
                    <p
                      className="small"
                      style={{
                        margin: 0,
                        maxHeight: 60,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {r.text.slice(0, 200)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : null}

        {tab === "documents" ? (
          <>
            <h2 style={{ fontSize: 22, marginBottom: 16 }}>Documents</h2>
            {documents.length === 0 ? (
              <div className="card">
                <p className="small" style={{ margin: 0 }}>
                  No documents yet. Uploaded files from your sessions will show
                  up here.
                </p>
              </div>
            ) : (
              <div className="grid" style={{ gap: 12 }}>
                {documents.map((d, i) => (
                  <div key={i} className="card" style={{ padding: 16 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 18 }}>📁</span>
                      <strong style={{ fontSize: 14 }}>{d.name}</strong>
                      <span className="muted small">
                        {d.chars.toLocaleString()} chars
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : null}
      </main>

      {/* Mobile bottom tab bar */}
      <nav className="mobile-bottomnav">
        {navItems.map((n) => (
          <button
            key={n.key}
            onClick={() => setTab(n.key)}
            className={tab === n.key ? "mobile-tab active" : "mobile-tab"}
          >
            <span className="mobile-tab-icon">{n.icon}</span>
            <span className="mobile-tab-label">{n.label}</span>
          </button>
        ))}
        <Link href="/pricing" className="mobile-tab">
          <span className="mobile-tab-icon">💳</span>
          <span className="mobile-tab-label">Plans</span>
        </Link>
      </nav>
    </div>
  );
}