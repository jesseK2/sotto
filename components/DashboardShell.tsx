"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  PLANS,
  formatPrice,
  normalizePlan,
  planPrice,
} from "@/lib/plans";
import { useCurrency } from "./CurrencyProvider";
import ThemeToggle from "./ThemeToggle";
import NewSessionForm from "./NewSessionForm";
import CancelRenewal from "./CancelRenewal";
import PlanStatus from "./PlanStatus";

type Session = {
  id: string;
  title: string;
  status: string;
  minutes: number;
  createdAt: number;
  mode?: string;
};

type Resume = {
  id: string;
  kind: string;
  name: string;
  chars: number;
  createdAt: number;
  preview: string;
};

type Tab = "sessions" | "resumes" | "documents";

export default function DashboardShell({
  user,
  budget,
  sessions,
}: {
  user: { email: string };
  budget: any;
  sessions: Session[];
}) {
  const currency = useCurrency();
  const [sessionList, setSessionList] = useState<Session[]>(sessions);
  const [tab, setTab] = useState<Tab>("sessions");
  const [filter, setFilter] = useState<"all" | "interview" | "regular">("all");
  const [search, setSearch] = useState("");
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [documents, setDocuments] = useState<Resume[]>([]);

  // The library lives on the account now, so it follows the user between
  // devices instead of dying with a browser profile.
  const loadLibrary = useCallback(async () => {
    try {
      const res = await fetch("/api/documents");
      if (!res.ok) return;
      const json = await res.json();
      const docs: Resume[] = Array.isArray(json.documents) ? json.documents : [];
      setResumes(docs.filter((d) => d.kind === "resume"));
      setDocuments(docs.filter((d) => d.kind !== "resume"));
    } catch {}
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  // A fresh read on every visit, so a file saved on another device shows up.
  useEffect(() => {
    if (tab === "resumes" || tab === "documents") void loadLibrary();
  }, [tab, loadLibrary]);

  const fileRef = useRef<HTMLInputElement>(null);
  const [docBusy, setDocBusy] = useState(false);
  const [docError, setDocError] = useState("");

  /** Supporting documents: briefs, playbooks, a long job description. */
  async function addDocumentFile(file: File) {
    setDocBusy(true);
    setDocError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/extract", { method: "POST", body: form });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not read that file.");
      const saved = await fetch("/api/documents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "document", name: file.name, text: json.text }),
      });
      const body = await saved.json().catch(() => ({}));
      if (!saved.ok) throw new Error(body.error || "Could not save that file.");
      setDocuments((ds) => [
        {
          id: body.document.id,
          kind: "document",
          name: body.document.name,
          chars: body.document.chars,
          createdAt: Date.now(),
          preview: String(json.text).slice(0, 240),
        },
        ...ds.filter((d) => d.id !== body.document.id),
      ]);
    } catch (err) {
      setDocError(err instanceof Error ? err.message : "Upload failed.");
    }
    setDocBusy(false);
  }

  async function removeSession(s: Session) {
    if (
      !window.confirm(
        `Delete "${s.title}"? Its transcript, answers and notes will be removed.`,
      )
    ) {
      return;
    }
    setSessionList((list) => list.filter((x) => x.id !== s.id));
    try {
      await fetch(`/api/session?id=${encodeURIComponent(s.id)}`, {
        method: "DELETE",
      });
    } catch {}
  }

  async function deleteMyAccount() {
    if (
      !window.confirm(
        "Delete your account and all of your sessions, transcripts, answers and documents? This cannot be undone.",
      )
    ) {
      return;
    }
    try {
      const res = await fetch("/api/account", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      if (res.ok) window.location.href = "/";
    } catch {}
  }

  async function removeDoc(doc: Resume) {
    setResumes((rs) => rs.filter((r) => r.id !== doc.id));
    setDocuments((ds) => ds.filter((d) => d.id !== doc.id));
    try {
      await fetch(`/api/documents?id=${encodeURIComponent(doc.id)}`, {
        method: "DELETE",
      });
    } catch {}
  }

  const filtered = sessionList.filter((s) => {
    if (search.trim()) {
      return s.title.toLowerCase().includes(search.trim().toLowerCase());
    }
    if (filter !== "all" && s.mode && s.mode !== filter) return false;
    return true;
  });

  const nav: { key: Tab; label: string; icon: string }[] = [
    { key: "sessions", label: "Sessions", icon: "☰" },
    { key: "resumes", label: "Résumés", icon: "▤" },
    { key: "documents", label: "Docs", icon: "▦" },
  ];

  const minutesLeft = Math.floor(budget.remainingSeconds / 60);

  return (
    <div className="dash">
      {/* ---------------------------------------------------- mobile top bar */}
      <header className="dash-topbar">
        <Link href="/" className="brand">
          <img className="brand-mark" src="/sotto-mark.png" alt="" width={20} height={20} />
          Sotto
        </Link>
        <div className="spacer" />
        <span className="pill">
          {budget.unlimited ? "Unlimited" : `${minutesLeft} min`}
        </span>
        <ThemeToggle />
        <form action="/api/auth/logout" method="post" style={{ margin: 0 }}>
          <button
            className="icon-btn"
            aria-label="Sign out"
            title="Sign out"
            style={{ fontSize: 13 }}
          >
            ⏻
          </button>
        </form>
      </header>

      {/* --------------------------------------------------------- sidebar */}
      <aside className="dash-sidebar">
        <Link href="/" className="brand" style={{ margin: "0 6px 14px" }}>
          <img className="brand-mark" src="/sotto-mark.png" alt="" width={20} height={20} />
          Sotto
        </Link>

        {nav.map((n) => (
          <button
            key={n.key}
            onClick={() => setTab(n.key)}
            className={`dash-nav-item${tab === n.key ? " active" : ""}`}
          >
            <span aria-hidden="true">{n.icon}</span>
            {n.key === "sessions" ? "Call Sessions" : n.label}
          </button>
        ))}

        <Link href="/pricing" className="dash-nav-item">
          <span aria-hidden="true">◈</span> Plans
        </Link>

        <div className="dash-plan">
          <div className="small" style={{ fontWeight: 600, color: "var(--text)" }}>
            {normalizePlan(budget.plan) === "free"
              ? budget.unlimited
                ? "Unlimited access"
                : "Free plan"
              : `${budget.planName} plan`}
          </div>
          {normalizePlan(budget.plan) !== "free" ? (
            <div className="small muted" style={{ marginTop: 2 }}>
              {formatPrice(
                planPrice(PLANS[normalizePlan(budget.plan)], currency),
                currency,
              )}
              {PLANS[normalizePlan(budget.plan)].priceNote}
            </div>
          ) : null}
          <div className="small muted" style={{ marginTop: 2 }}>
            {budget.unlimited
              ? `${Math.round(budget.sessionLimitSeconds / 60)} min per call`
              : `${minutesLeft} min left`}
          </div>
          {budget.canManageBilling && budget.periodEndsAt ? (
            <div className="small muted" style={{ marginTop: 4 }}>
              {budget.cancelPending ? "Ends " : "Renews "}
              {new Date(budget.periodEndsAt).toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
              })}
            </div>
          ) : null}
          {budget.canManageBilling && !budget.cancelPending ? (
            budget.cancelReady ? (
              <CancelRenewal />
            ) : (
              <p className="small muted" style={{ margin: "8px 0 0" }}>
                The payment is still confirming. Cancel renewal shows here when
                it is done.
              </p>
            )
          ) : null}
          {budget.isFree ? (
            <Link
              href="/pricing"
              className="btn btn-primary"
              style={{ width: "100%", marginTop: 10, fontSize: 13 }}
            >
              Upgrade
            </Link>
          ) : null}
        </div>

        <div className="dash-user">
          <div className="avatar">{user.email.charAt(0).toUpperCase()}</div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              className="small"
              style={{ fontWeight: 600, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
            >
              {user.email.split("@")[0]}
            </div>
          </div>
          <ThemeToggle />
        </div>

        <form action="/api/auth/logout" method="post" style={{ margin: 0 }}>
          <button
            className="btn"
            style={{ width: "100%", fontSize: 13, minHeight: 38 }}
          >
            Sign out
          </button>
        </form>

        <button
          className="btn btn-ghost"
          style={{ width: "100%", fontSize: 12, minHeight: 34 }}
          onClick={() => void deleteMyAccount()}
          title="Delete the account and all data"
        >
          Delete account
        </button>
      </aside>

      {/* ------------------------------------------------------------ main */}
      <main className="dash-main">
        <PlanStatus budget={budget} />

        {budget.isFree && !budget.unlimited ? (
          <div
            className="card"
            style={{
              marginBottom: 16,
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "12px 14px",
              flexWrap: "wrap",
            }}
          >
            <span className="pill pill-warn">
              {budget.callsUsed}/{budget.callsLimit} free calls used
            </span>
            <span className="small">
              {budget.remainingSeconds > 0
                ? `${minutesLeft} minutes left on the free plan.`
                : "No minutes left."}
            </span>
            <div className="spacer" />
            <Link
              href="/pricing"
              className="btn btn-primary"
              style={{ fontSize: 13, minHeight: 38 }}
            >
              Upgrade
            </Link>
          </div>
        ) : null}

        {tab === "sessions" ? (
          <>
            <div
              className="row"
              style={{ justifyContent: "space-between", marginBottom: 16 }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: 22 }}>Call Sessions</h2>
                <p className="small" style={{ margin: "2px 0 0" }}>
                  {sessionList.length} {sessionList.length === 1 ? "session" : "sessions"} ·{" "}
                  {budget.unlimited ? "unlimited minutes" : `${minutesLeft} min left`}
                </p>
              </div>
              <NewSessionForm label="New session" canMock={!!budget.canMock} />
            </div>

            <div className="row" style={{ marginBottom: 12, gap: 8 }}>
              <input
                className="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search sessions…"
                aria-label="Search sessions"
              />
              <div className="tabbar" style={{ marginBottom: 0 }}>
                {(["all", "interview", "regular"] as const).map((f) => (
                  <button
                    key={f}
                    className={filter === f ? "btn btn-primary" : "btn"}
                    style={{ minHeight: 38, fontSize: 13 }}
                    onClick={() => setFilter(f)}
                  >
                    {f === "all" ? "All" : f === "interview" ? "Interview" : "Regular"}
                  </button>
                ))}
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="card" style={{ textAlign: "center", padding: 28 }}>
                <p style={{ margin: "0 0 14px" }}>
                  {sessionList.length === 0
                    ? "No sessions yet. Create one and Sotto listens while you talk."
                    : "No sessions match that search."}
                </p>
                <NewSessionForm
                  label="Start your first session"
                  canMock={!!budget.canMock}
                />
              </div>
            ) : (
              <ul className="session-list" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {filtered.map((s) => (
                  <li key={s.id} className="session-card">
                    <div className="session-card-main">
                      <div className="session-card-title">{s.title}</div>
                      <div className="session-card-meta">
                        {new Date(s.createdAt).toLocaleDateString(undefined, {
                          day: "numeric",
                          month: "short",
                        })}
                        {" · "}
                        {s.minutes} min
                        {s.mode ? ` · ${s.mode}` : ""}
                      </div>
                    </div>
                    <span
                      className={s.status === "active" ? "pill pill-live" : "pill"}
                    >
                      {s.status}
                    </span>
                    <Link
                      className="btn"
                      href={`/session?id=${s.id}`}
                      style={{ minHeight: 38, fontSize: 13 }}
                    >
                      {s.status === "ended" ? "View" : "Join"}
                    </Link>
                    <button
                      className="btn btn-ghost"
                      style={{ minHeight: 38, fontSize: 13 }}
                      onClick={() => void removeSession(s)}
                    >
                      Delete
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}

        {tab === "resumes" ? (
          <>
            <h2 style={{ fontSize: 22, margin: 0 }}>Résumés</h2>
            <p className="small" style={{ margin: "4px 0 14px" }}>
              Upload the same CV again and it updates its entry here. Use
              Delete to remove one you no longer need.
            </p>
            {resumes.length === 0 ? (
              <div className="card" style={{ textAlign: "center", padding: 28 }}>
                <p style={{ margin: "0 0 14px" }}>
                  No résumés yet. Upload one when you create a session and it is
                  kept here.
                </p>
                <NewSessionForm
                  label="Add a résumé"
                  onLibraryChange={loadLibrary}
                  canMock={!!budget.canMock}
                />
              </div>
            ) : (
              <div className="grid" style={{ gap: 10 }}>
                {resumes.map((r) => (
                  <div key={r.id} className="card" style={{ padding: 14 }}>
                    <div className="row" style={{ gap: 8, marginBottom: 6 }}>
                      <strong style={{ fontSize: 14 }}>{r.name}</strong>
                      <span className="muted small">
                        {r.chars.toLocaleString()} chars ·{" "}
                        {new Date(r.createdAt).toLocaleDateString()}
                      </span>
                      <div className="spacer" />
                      <button
                        className="btn btn-ghost"
                        style={{ minHeight: 30, fontSize: 12, padding: "0 8px" }}
                        onClick={() => void removeDoc(r)}
                      >
                        Delete
                      </button>
                    </div>
                    <p
                      className="small"
                      style={{ margin: 0, maxHeight: 54, overflow: "hidden" }}
                    >
                      {r.preview}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : null}

        {tab === "documents" ? (
          <>
            <div
              className="row"
              style={{ justifyContent: "space-between", marginBottom: 14 }}
            >
              <div>
                <h2 style={{ fontSize: 22, margin: 0 }}>Documents</h2>
                <p className="small" style={{ margin: "2px 0 0" }}>
                  Briefs, playbooks or a long job description — answers can use
                  them.
                </p>
              </div>
              <button
                className="btn btn-primary"
                onClick={() => fileRef.current?.click()}
                disabled={docBusy}
              >
                {docBusy ? "Reading…" : "＋ Add a document"}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.docx,.txt,.md,.rtf"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void addDocumentFile(file);
                  e.target.value = "";
                }}
              />
            </div>
            {docError ? <div className="error">{docError}</div> : null}
            {documents.length === 0 ? (
              <div className="card" style={{ textAlign: "center", padding: 28 }}>
                <p style={{ margin: 0 }}>
                  Nothing here yet. Add a file and it is kept on your account,
                  ready for the next call.
                </p>
              </div>
            ) : (
              <div className="grid" style={{ gap: 10 }}>
                {documents.map((d) => (
                  <div key={d.id} className="card" style={{ padding: 14 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <strong style={{ fontSize: 14 }}>{d.name}</strong>
                      <span className="muted small">
                        {d.chars.toLocaleString()} chars
                      </span>
                      <div className="spacer" />
                      <button
                        className="btn btn-ghost"
                        style={{ minHeight: 30, fontSize: 12, padding: "0 8px" }}
                        onClick={() => void removeDoc(d)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : null}
      </main>

      {/* ------------------------------------------------------ bottom tabs */}
      <nav className="dash-bottomnav" aria-label="Sections">
        {nav.map((n) => (
          <button
            key={n.key}
            onClick={() => setTab(n.key)}
            className={`mobile-tab${tab === n.key ? " active" : ""}`}
          >
            <span className="mobile-tab-icon" aria-hidden="true">
              {n.icon}
            </span>
            <span className="mobile-tab-label">{n.label}</span>
          </button>
        ))}
        <Link href="/pricing" className="mobile-tab">
          <span className="mobile-tab-icon" aria-hidden="true">
            ◈
          </span>
          <span className="mobile-tab-label">Plans</span>
        </Link>
      </nav>
    </div>
  );
}
