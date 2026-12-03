"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

const MODELS = [
  { value: "gemini-3-flash-preview", label: "Gemini 3 Flash (preview)" },
  { value: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite" },
  { value: "gpt-4.1-mini", label: "GPT-4.1 mini" },
  { value: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
];

const LANGUAGES = [
  { value: "English", label: "English" },
  { value: "Spanish", label: "Spanish" },
  { value: "French", label: "French" },
  { value: "German", label: "German" },
  { value: "Portuguese", label: "Portuguese" },
  { value: "Hindi", label: "Hindi" },
  { value: "Chinese", label: "Chinese" },
];

export default function NewSessionForm() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"interview" | "regular">("interview");
  const [company, setCompany] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [context, setContext] = useState("");
  const [instructions, setInstructions] = useState("");
  const [model, setModel] = useState("gemini-3-flash-preview");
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
      setContext((prev) => {
        const text = json.text as string;
        if (prev.trim()) return `${prev.trim()}\n\n---\n\n${text}`;
        return text;
      });
      setUploadChars(json.chars || 0);
      // remember in the resume library
      try {
        const lib = JSON.parse(localStorage.getItem("sotto.resumes") || "[]");
        lib.unshift({
          name: file.name,
          text: json.text,
          chars: json.chars,
          at: Date.now(),
        });
        localStorage.setItem("sotto.resumes", JSON.stringify(lib.slice(0, 20)));
      } catch {}
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
      setUploadName("");
    } finally {
      setUploading(false);
    }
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

  function clearUpload() {
    setUploadName("");
    setUploadChars(0);
    setUploadError("");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const parts: string[] = [];
    if (company.trim()) parts.push(`Company: ${company.trim()}`);
    if (jobDescription.trim()) parts.push(`Job description:\n${jobDescription.trim()}`);
    if (context.trim()) parts.push(`Background / resume:\n${context.trim()}`);
    const fullContext = parts.join("\n\n");
    const res = await fetch("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: company ? `${company} — ${mode}` : "Untitled call",
        mode,
        context: fullContext,
        instructions,
        model,
        language,
      }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(
        json.error === "out-of-minutes"
          ? "You have used all your minutes. Upgrade to keep going."
          : json.error || "Could not create the session.",
      );
      return;
    }
    // persist auto-answer preference for the live page
    try {
      localStorage.setItem("sotto.autoAnswer", autoAnswer ? "1" : "0");
      localStorage.setItem("sotto.saveTranscript", saveTranscript ? "1" : "0");
    } catch {}
    router.push(`/session?id=${json.session.id}`);
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2 style={{ fontSize: 20 }}>Create session</h2>
      <p className="small">
        Prepare Sotto with context for more relevant answers during your call.
      </p>
      {error ? <div className="error">{error}</div> : null}

      {/* Session type */}
      <div className="field">
        <span>Session type</span>
        <div className="row" style={{ gap: 8, marginTop: 4 }}>
          {(["interview", "regular"] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={mode === m ? "btn btn-primary" : "btn"}
              style={{ flex: 1 }}
              onClick={() => setMode(m)}
            >
              {m === "interview" ? "Interview" : "Regular call"}
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span>Company</span>
        <input
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          placeholder="Microsoft, Stripe, …"
        />
      </label>

      <label className="field">
        <span>Job description</span>
        <textarea
          value={jobDescription}
          onChange={(e) => setJobDescription(e.target.value)}
          placeholder="Paste the job post. Sotto will use it to tailor answers."
          rows={4}
        />
      </label>

      {/* Resume upload */}
      <div className="field">
        <span>Resume / CV</span>
        <div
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
            if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
          }}
          style={{
            marginTop: 6,
            border: `2px dashed ${dragOver ? "var(--accent)" : "var(--line)"}`,
            borderRadius: 12,
            padding: "16px",
            textAlign: "center",
            cursor: "pointer",
            background: dragOver ? "var(--hover)" : "transparent",
            transition: "border-color 0.15s, background 0.15s",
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
          ) : uploadName ? (
            <p className="small" style={{ margin: 0 }}>
              ✓ <strong>{uploadName}</strong> — {uploadChars.toLocaleString()}{" "}
              characters added
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  clearUpload();
                }}
                style={{
                  marginLeft: 10,
                  background: "none",
                  border: "none",
                  color: "var(--muted)",
                  cursor: "pointer",
                  textDecoration: "underline",
                  padding: 0,
                  font: "inherit",
                }}
              >
                clear
              </button>
            </p>
          ) : (
            <>
              <p style={{ margin: 0, fontWeight: 600 }}>Drop your résumé here</p>
              <p className="small" style={{ margin: "4px 0 0" }}>
                or click to browse — PDF, DOCX, TXT or Markdown (up to 10 MB)
              </p>
            </>
          )}
        </div>
        {uploadError ? (
          <div className="error" style={{ marginTop: 8 }}>{uploadError}</div>
        ) : null}
      </div>

      <label className="field">
        <span>Extra context / notes</span>
        <textarea
          value={context}
          onChange={(e) => setContext(e.target.value)}
          placeholder="Anything else Sotto should know…"
          rows={4}
        />
      </label>

      {/* Output settings */}
      <div className="grid cols-2" style={{ gap: 12 }}>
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
          <span>Language</span>
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Behavior */}
      <div className="field">
        <span>Behavior</span>
        <div className="row" style={{ gap: 16, marginTop: 4 }}>
          <label className="row small" style={{ gap: 6, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={autoAnswer}
              onChange={(e) => setAutoAnswer(e.target.checked)}
              style={{ width: "auto" }}
            />
            Auto answer
          </label>
          <label className="row small" style={{ gap: 6, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={saveTranscript}
              onChange={(e) => setSaveTranscript(e.target.checked)}
              style={{ width: "auto" }}
            />
            Save transcript
          </label>
        </div>
      </div>

      <label className="field">
        <span>Standing instructions for every answer</span>
        <textarea
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder="Answer in two sentences. Be concrete, cite numbers from my CV."
          rows={3}
        />
      </label>

      <button className="btn btn-primary" disabled={busy} style={{ width: "100%" }}>
        {busy ? "Creating…" : "Create session"}
      </button>
    </form>
  );
}