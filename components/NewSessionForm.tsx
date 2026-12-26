"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LANGUAGES, MODELS } from "@/lib/models";

/**
 * Creating a call takes two short steps, the way Parakeet does it: what the
 * call is about, then how answers should be written. Both live in one sheet so
 * a phone never scrolls through a wall of fields.
 */
export default function NewSessionForm({
  label = "New session",
  onLibraryChange,
  canMock = false,
}: {
  label?: string;
  /** Called after a résumé is saved, so an open library list can refresh. */
  onLibraryChange?: () => void;
  /** Mock practice interviews come with Professional and Premium. */
  canMock?: boolean;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<0 | 1>(0);

  const [mode, setMode] = useState<"interview" | "regular" | "mock">(
    "interview",
  );
  const [company, setCompany] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [context, setContext] = useState("");
  const [instructions, setInstructions] = useState("");
  const [model, setModel] = useState("gemini-3.5-flash-lite");
  const [language, setLanguage] = useState("English");
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [saveTranscript, setSaveTranscript] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadName, setUploadName] = useState("");
  const [uploadChars, setUploadChars] = useState(0);
  const [uploadError, setUploadError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  // The résumé keeps its own file, separate from the notes box, so reading a
  // CV never overwrites what the user typed. Both are sent with the session.
  const [resumeText, setResumeText] = useState("");

  async function uploadFile(file: File) {
    setUploading(true);
    setUploadError("");
    setUploadName(file.name);
    setUploadChars(0);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/extract", { method: "POST", body: form });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not read that file.");
      setResumeText(json.text as string);
      setUploadChars(json.chars || 0);
      // Keep a copy in the account's library, so it is reusable on any device.
      // The same file again updates its entry instead of adding a second one.
      await fetch("/api/documents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "resume",
          name: file.name,
          text: json.text,
        }),
      }).catch(() => {});
      onLibraryChange?.();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
      setUploadName("");
    } finally {
      setUploading(false);
    }
  }

  function removeResume() {
    setResumeText("");
    setUploadName("");
    setUploadChars(0);
    setUploadError("");
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) uploadFile(file);
    e.target.value = "";
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) uploadFile(file);
  }

  const mockLocked = mode === "mock" && !canMock;

  async function submit() {
    if (busy) return;
    if (mockLocked) {
      setError(
        "Mock practice interviews come with Professional and Premium. Live calls still work on your plan.",
      );
      return;
    }
    setBusy(true);
    setError("");
    const parts: string[] = [];
    if (company.trim()) parts.push(`Company: ${company.trim()}`);
    if (jobDescription.trim())
      parts.push(`Job description:\n${jobDescription.trim()}`);
    if (resumeText.trim()) parts.push(`Background / resume:\n${resumeText.trim()}`);
    if (context.trim()) parts.push(`Notes:\n${context.trim()}`);
    const fullContext = parts.join("\n\n");

    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: company.trim()
            ? `${company.trim()} — ${
                mode === "mock" ? "mock interview" : mode === "interview" ? "interview" : "call"
              }`
            : mode === "mock"
              ? "Mock interview"
              : mode === "interview"
                ? "Interview"
                : "Call session",
          mode,
          context: fullContext,
          instructions,
          model,
          language,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          json.error === "out-of-minutes"
            ? "You have used all your minutes. Upgrade to keep going."
            : json.error === "mock-locked"
              ? "Mock practice interviews come with Professional and Premium. Live calls still work on your plan."
              : json.error || "Could not create the session.",
        );
        setBusy(false);
        return;
      }
      try {
        localStorage.setItem("sotto.autoAnswer", autoAnswer ? "1" : "0");
        localStorage.setItem("sotto.saveTranscript", saveTranscript ? "1" : "0");
      } catch {}
      router.push(`/session?id=${json.session.id}`);
    } catch {
      setError("Network error — check your connection and try again.");
      setBusy(false);
    }
  }

  function close() {
    setOpen(false);
    setStep(0);
    setError("");
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">＋</span> {label}
      </button>

      {open ? (
        <div
          className="sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Create session"
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div className="sheet">
            <div className="sheet-head">
              <div className="steps-bar">
                <span className={step === 0 ? "n on" : "n"}>1</span>
                <span>Details</span>
                <span style={{ opacity: 0.5 }}>·</span>
                <span className={step === 1 ? "n on" : "n"}>2</span>
                <span>Preferences</span>
              </div>
              <div className="spacer" />
              <button
                type="button"
                className="icon-btn"
                onClick={close}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <div className="sheet-body">
              {error ? <div className="error">{error}</div> : null}

              {step === 0 ? (
                <>
                  <div className="field">
                    <span>What kind of call?</span>
                    <div className="row" style={{ gap: 8 }}>
                      {(
                        [
                          { id: "interview", label: "Interview" },
                          { id: "mock", label: "Mock practice" },
                          { id: "regular", label: "Regular call" },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={mode === m.id ? "btn btn-primary" : "btn"}
                          style={{ flex: 1, fontSize: 13, padding: "0 6px" }}
                          aria-pressed={mode === m.id}
                          onClick={() => setMode(m.id)}
                        >
                          {m.label}
                          {m.id === "mock" && !canMock ? " 🔒" : ""}
                        </button>
                      ))}
                    </div>
                    <span className="small muted" style={{ marginTop: 6 }}>
                      {mockLocked
                        ? "Mock practice interviews come with Professional and Premium. "
                        : mode === "mock"
                          ? "Sotto plays the interviewer: you type answers, it asks the next question, and notes follow at the end. No microphone needed."
                          : mode === "regular"
                            ? "Sales calls, standups, lectures — answers without the interview framing."
                            : "Live help on a real interview: it listens and suggests what to say next."}
                      {mockLocked ? (
                        <Link href="/pricing" style={{ textDecoration: "underline" }}>
                          See plans
                        </Link>
                      ) : null}
                    </span>
                  </div>

                  <label className="field">
                    <span>Company (optional)</span>
                    <input
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder="Microsoft, Stripe, …"
                      autoComplete="organization"
                    />
                  </label>

                  <label className="field">
                    <span>Job description (optional)</span>
                    <textarea
                      value={jobDescription}
                      onChange={(e) => setJobDescription(e.target.value)}
                      placeholder="Paste the job post — answers get tailored to it."
                      rows={4}
                    />
                  </label>

                  <div className="field">
                    <span>Résumé / CV</span>
                    <div
                      className={dragOver ? "upload-zone over" : "upload-zone"}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOver(true);
                      }}
                      onDragLeave={() => setDragOver(false)}
                      onDrop={onDrop}
                      onClick={() => fileInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ")
                          fileInputRef.current?.click();
                      }}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".pdf,.docx,.txt,.md,.rtf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                        onChange={onFileChange}
                        style={{ display: "none" }}
                      />
                      {uploading ? (
                        <p className="small" style={{ margin: 0 }}>
                          Reading <strong>{uploadName}</strong>…
                        </p>
                      ) : uploadName && resumeText ? (
                        <>
                          <p className="small" style={{ margin: 0 }}>
                            ✓ <strong>{uploadName}</strong> ·{" "}
                            {uploadChars.toLocaleString()} characters read
                          </p>
                          <p
                            className="small muted"
                            style={{
                              margin: "6px 0 0",
                              maxHeight: 54,
                              overflow: "hidden",
                            }}
                          >
                            {resumeText.slice(0, 220)}
                            {resumeText.length > 220 ? "…" : ""}
                          </p>
                          <button
                            type="button"
                            className="btn"
                            style={{ marginTop: 8, fontSize: 12, padding: "0 10px" }}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeResume();
                            }}
                          >
                            Remove
                          </button>
                        </>
                      ) : (
                        <>
                          <p style={{ margin: 0, fontWeight: 600, color: "var(--text)" }}>
                            Upload résumé
                          </p>
                          <p className="small" style={{ margin: "4px 0 0" }}>
                            PDF, DOCX, TXT or MD — up to 10 MB
                          </p>
                        </>
                      )}
                    </div>
                    {uploadError ? (
                      <div className="error" style={{ marginTop: 8 }}>
                        {uploadError}
                      </div>
                    ) : null}
                  </div>

                  <label className="field">
                    <span>Notes for context (optional)</span>
                    <textarea
                      value={context}
                      onChange={(e) => setContext(e.target.value)}
                      placeholder="Anything else Sotto should know before the call…"
                      rows={4}
                    />
                    <span className="small muted" style={{ marginTop: 6 }}>
                      Your résumé goes in the box above, not here. This box is
                      only for your own notes.
                    </span>
                  </label>
                </>
              ) : (
                <>
                  <label className="field">
                    <span>Answer model</span>
                    <select value={model} onChange={(e) => setModel(e.target.value)}>
                      {MODELS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Call language</span>
                    <select
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                    <span className="small muted" style={{ marginTop: 6 }}>
                      The language the call is spoken in. Transcription and
                      answers both follow it.
                    </span>
                  </label>

                  <label className="field">
                    <span>Instructions for every answer</span>
                    <textarea
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                      placeholder="Answer in two sentences. Be concrete, cite numbers from my CV."
                      rows={3}
                    />
                  </label>

                  <div className="field">
                    <span>Behaviour</span>
                    <div className="stack" style={{ gap: 4 }}>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={autoAnswer}
                          onChange={(e) => setAutoAnswer(e.target.checked)}
                        />
                        Auto answer questions as they are asked
                      </label>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={saveTranscript}
                          onChange={(e) => setSaveTranscript(e.target.checked)}
                        />
                        Save the transcript with this session
                      </label>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="sheet-foot">
              {step === 0 ? (
                <>
                  <button type="button" className="btn" onClick={close}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setStep(1)}
                  >
                    Next
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setStep(0)}
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={submit}
                    disabled={busy}
                  >
                    {busy ? "Starting…" : "Start session"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
