"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import ThemeToggle from "./ThemeToggle";
import { LANGUAGES, MODELS } from "@/lib/models";
import { MOCK_TURNS } from "@/lib/mock";
import { browserLocaleFor } from "@/lib/asr";
import {
  FREE_SESSION_MINUTES,
  PAID_SESSION_MINUTES,
  PLANS,
  formatPrice,
  planPrice,
} from "@/lib/plans";
import { useCurrency } from "./CurrencyProvider";

type Speaker = "you" | "them";
type Line = { at: number; text: string; speaker?: Speaker };
/** Where a chunk of audio came from: shared tab = interviewer, mic = you. */
type Source = "tab" | "mic" | "mix";
type Status = "created" | "active" | "ended";
type Meter = { kind: "tab" | "mic"; analyser: AnalyserNode };

/** RMS above this counts as "audio is arriving". */
const HEARD_LEVEL = 0.015;


/** Floor between automatic answers: stops one question firing twice. */
const MIN_GAP_MS = 1000;

/** How long an interim line must stay unchanged before we answer it. */
const SPEC_WAIT_MS = 450;

const QUESTION_OPENERS =
  /^(what|how|why|when|where|who|which|tell me|walk me|talk me through|give me|describe|explain|suppose|imagine|can you|could you|would you|have you|do you|did you|are you)\b/i;

const QUESTION_WORDS_LATIN =
  /\b(what|how|why|when|where|who|which|tell me|walk me|describe|explain|give me|suppose|imagine|let'?s say|can you|could you|would you|do you|did you|have you|qué|cómo|por qué|cuál|cuándo|dónde|comment|pourquoi|quand|où|quel|was|wie|warum|wann|wo|welche|qual|quando|onde|почему|что|как)\b/i;

const QUESTION_WORDS_OTHER =
  /(什么|怎么|为什么|哪|吗|ماذا|كيف|لماذا|متى|أين|هل|何|どう|なぜ|いつ|どこ|क्या|कैसे|क्यों|कब|कहाँ)/;

function looksLikeQuestion(text: string): boolean {
  return /\?\s*$/.test(text) || QUESTION_OPENERS.test(text);
}

function maybeQuestion(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (looksLikeQuestion(clean)) return true;
  // Interim results often lack final punctuation; treat a reasonably long
  // utterance that contains a question word anywhere as a question.
  if (clean.split(/\s+/).length < 5) return false;
  return QUESTION_WORDS_LATIN.test(clean) || QUESTION_WORDS_OTHER.test(clean);
}

/**
 * Browsers leave a permission prompt pending forever if the user never answers
 * it, which used to leave the set-up card stuck on "Waiting". Fail loudly
 * instead, and stop any stream that arrives after we gave up.
 */
function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  onLate?: (value: T) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(
        Object.assign(new Error("no answer from the browser"), {
          name: "TimeoutError",
        }),
      );
    }, ms);
    p.then(
      (value) => {
        clearTimeout(timer);
        if (settled) onLate?.(value);
        else {
          settled = true;
          resolve(value);
        }
      },
      (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      },
    );
  });
}

function stopStream(stream: MediaStream) {
  try {
    stream.getTracks().forEach((t) => t.stop());
  } catch {}
}

function meterWidth(rms: number): number {
  // Speech sits around 0.02–0.2 RMS, so stretch it across the bar.
  return Math.min(100, Math.round(rms * 400));
}

export default function LiveSession({ sessionId }: { sessionId: string }) {
  const currency = useCurrency();
  const [title, setTitle] = useState("Call session");
  const [sessionContext, setSessionContext] = useState("");
  const [sessionInstructions, setSessionInstructions] = useState("");
  const [sessionMode, setSessionMode] = useState("");
  const [copied, setCopied] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedNotes, setCopiedNotes] = useState(false);
  const [startingAgain, setStartingAgain] = useState(false);
  type SavedAnswer = {
    id: string;
    question: string;
    answer: string;
    source: string;
    created_at: number;
  };
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([]);
  const [followup, setFollowup] = useState("");
  const [askingFollowup, setAskingFollowup] = useState(false);
  const [notes, setNotes] = useState("");
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesError, setNotesError] = useState("");
  const [mockBusy, setMockBusy] = useState(false);
  const [mockDone, setMockDone] = useState(false);
  /** Practice interviews speak by default; typing is one tap away. */
  const [mockVoice, setMockVoice] = useState(true);
  const [mockListening, setMockListening] = useState(false);
  const [mockSpeaking, setMockSpeaking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [status, setStatus] = useState<Status>("created");
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState("");
  const [answer, setAnswer] = useState("");
  const [provider, setProvider] = useState("");
  const [remaining, setRemaining] = useState(0);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState("");
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [showDebug, setShowDebug] = useState(false);
  useEffect(() => {
    // Diagnostics only when asked for: a floating button would sit on top of
    // the answer composer on a phone.
    try {
      setShowDebug(new URLSearchParams(window.location.search).has("debug"));
    } catch {}
  }, []);
  const [asrState, setAsrState] = useState("idle");
  const [lastPartialAt, setLastPartialAt] = useState<number | null>(null);
  const [lastFinalAt, setLastFinalAt] = useState<number | null>(null);
  const [lastTtft, setLastTtft] = useState<number | null>(null);
  const [setupError, setSetupError] = useState("");
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () =>
      setIsMobile(
        window.innerWidth <= 640 ||
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent),
      );
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<
    null | "minutes" | "answers" | "interview"
  >(null);
  const [answersUsed, setAnswersUsed] = useState(0);
  const [answersLimit, setAnswersLimit] = useState<number | null>(null);
  const [sessionLimitSeconds, setSessionLimitSeconds] = useState(0);
  const [callsUsed, setCallsUsed] = useState(0);
  const [callsLimit, setCallsLimit] = useState<number | null>(null);
  const [unlimited, setUnlimited] = useState(false);
  const [timing, setTiming] = useState<{
    ttftMs: number | null;
    totalMs: number;
  } | null>(null);
  const [timingStats, setTimingStats] = useState({
    count: 0,
    ttftCount: 0,
    sumTtft: 0,
    sumTotal: 0,
  });
  const [asrMode, setAsrMode] = useState<string>("");
  const [sessionModel, setSessionModel] = useState<string>("");
  const [sessionLanguage, setSessionLanguage] = useState<string>("");
  /** Practice call: the model is the interviewer, so nothing is listened to. */
  const isMock = sessionMode === "mock";

  // first-run audio check
  const [captureReady, setCaptureReady] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [hasTab, setHasTab] = useState(false);
  const [hasMic, setHasMic] = useState(false);
  const [tabLevel, setTabLevel] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [tabHeard, setTabHeard] = useState(false);
  const [micHeard, setMicHeard] = useState(false);
  const [testTone, setTestTone] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  /** The microphone used for a spoken practice answer. */
  const mockRecRef = useRef<any>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const levelRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const metersRef = useRef<Meter[]>([]);
  const sinkRef = useRef<((buf: ArrayBuffer, source: Source) => void) | null>(
    null,
  );
  const stopCaptureRef = useRef<(() => void) | null>(null);
  const recognitionRef = useRef<any>(null);
  const runningRef = useRef(false);
  const autoRef = useRef(true);
  const asrPrefRef = useRef<string>("");
  const pendingRef = useRef<string | null>(null);
  const lastAutoRef = useRef(0);
  const limitHitRef = useRef(false);
  const lastSpecRef = useRef<string | null>(null);
  /** Last interim line we are waiting on, and its settle timer. */
  const specRef = useRef<string | null>(null);
  const specTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toneCtxRef = useRef<AudioContext | null>(null);
  const toneOscRef = useRef<OscillatorNode | null>(null);
  const toneMeterRef = useRef<Meter | null>(null);
  const directRef = useRef(false);
  const retriesRef = useRef(0);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  /* ------------------------------------------- the split between the panes */
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startY: number; startH: number; max: number } | null>(
    null,
  );
  const [answerH, setAnswerH] = useState<number | null>(null);

  const answerPane = () => bodyRef.current?.lastElementChild as HTMLElement | null;

  /** Drag the divider so the reader decides how much call they see at once. */
  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    if (!isMobile) return;
    const body = bodyRef.current;
    const pane = answerPane();
    if (!body || !pane) return;
    const startH = pane.getBoundingClientRect().height;
    dragRef.current = {
      startY: e.clientY,
      startH,
      max: Math.max(180, body.getBoundingClientRect().height - 150),
    };
    setAnswerH(startH);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  }

  function moveResize(e: React.PointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d) return;
    const next = Math.min(Math.max(d.startH - (e.clientY - d.startY), 150), d.max);
    setAnswerH(next);
  }

  function endResize(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  }

  function nudgeResize(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!isMobile) return;
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const body = bodyRef.current;
    const pane = answerPane();
    if (!body || !pane) return;
    const base = answerH ?? pane.getBoundingClientRect().height;
    const max = Math.max(180, body.getBoundingClientRect().height - 150);
    setAnswerH(
      Math.min(Math.max(base + (e.key === "ArrowUp" ? 32 : -32), 150), max),
    );
  }

  // Keep the newest line in view while the call is running.
  useEffect(() => {
    if (!running) return;
    const node = transcriptEndRef.current;
    if (!node) return;
    try {
      node.scrollIntoView({ block: "end" });
    } catch {}
  }, [lines.length, interim, running]);

  // The create-session sheet stores the preference; honour it on load.
  useEffect(() => {
    try {
      const v = localStorage.getItem("sotto.autoAnswer");
      if (v === "0" || v === "1") setAutoAnswer(v === "1");
    } catch {}
  }, []);

  useEffect(() => {
    autoRef.current = autoAnswer;
  }, [autoAnswer]);

  // Write the notes as soon as a real call ends. A one-line test call is not
  // worth a model request, so that case gets the button instead.
  const notesAskedRef = useRef(false);
  useEffect(() => {
    if (status !== "ended" || notes || notesAskedRef.current) return;
    if (lines.length < 3) return;
    notesAskedRef.current = true;
    void generateNotes(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, lines.length, notes]);

  /* --------------------------------------------- keyboard shortcuts */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && menuOpen) {
        setMenuOpen(false);
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey) return;
      if (e.key === "Enter" && !isMock) {
        // Answer whatever was said last, from anywhere on the page.
        if (busy || lines.length === 0) return;
        e.preventDefault();
        void ask(lines[lines.length - 1].text);
        return;
      }
      if (e.key.toLowerCase() === "c" && answer) {
        e.preventDefault();
        void copyAnswer();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMock, busy, lines, answer, menuOpen]);

  /* ------------------------------------------------------- load state */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [s, c] = await Promise.all([
        fetch(`/api/session?id=${sessionId}`),
        fetch("/api/config"),
      ]);
      if (!s.ok) {
        setNotice("Session not found. Open it from your dashboard.");
        return;
      }
      const sJson = await s.json();
      const cJson = await c.json();
      if (cancelled) return;
      setTitle(sJson.session.title);
      setSessionModel(sJson.session.model || "");
      setSessionLanguage(sJson.session.language || "");
      setSessionContext(sJson.session.context || "");
      setSessionInstructions(sJson.session.instructions || "");
      setSessionMode(sJson.session.mode || "");
      setNotes(sJson.session.notes || "");
      setMockDone(
        (sJson.transcript || []).filter((l: Line) => l.speaker === "them")
          .length >= MOCK_TURNS,
      );
      setStatus(sJson.session.status);
      setLines(sJson.transcript || []);
      setRemaining(sJson.budget?.remainingSeconds ?? 0);
      setAnswersUsed(sJson.answers?.used ?? 0);
      setAnswersLimit(sJson.answers?.limit ?? null);
      setSavedAnswers(sJson.answers?.list ?? []);
      setSessionLimitSeconds(sJson.budget?.sessionLimitSeconds ?? 0);
      setCallsUsed(sJson.budget?.callsUsed ?? 0);
      setCallsLimit(sJson.budget?.callsLimit ?? null);
      setUnlimited(Boolean(sJson.budget?.unlimited));
      const t = sJson.timing;
      if (t) {
        const ttftCount = t.avgTtftMs != null ? (t.count ?? 0) : 0;
        setTimingStats({
          count: t.count ?? 0,
          ttftCount,
          sumTtft: (t.avgTtftMs ?? 0) * ttftCount,
          sumTotal: (t.avgTotalMs ?? 0) * (t.count ?? 0),
        });
        if (t.last) setTiming(t.last);
      }
      setAsrMode(cJson.asr);
      asrPrefRef.current = cJson.asr;
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  /* ------------------------------------------------ local countdown */
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      setRemaining((r) => Math.max(0, r - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [running]);

  /* ------------- auto answer: fire on the spot, drain any queue ------- */
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      if (!autoRef.current || limitHitRef.current) return;
      const pending = pendingRef.current;
      if (!pending) return;
      if (Date.now() - lastAutoRef.current < MIN_GAP_MS) return;
      pendingRef.current = null;
      void ask(pending, "auto");
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  /**
   * Answer on an unfinished transcript line, so we don't wait for endpointing.
   * The line must stop changing for a moment first: interim text is still
   * being corrected, and answering half a question gives a wrong answer.
   */
  function maybeSpeculate(raw: string) {
    if (!autoRef.current || limitHitRef.current) return;
    const clean = raw.trim();
    if (!maybeQuestion(clean)) return;
    if (clean.split(/\s+/).length < 5) return;
    if (Date.now() - lastAutoRef.current < MIN_GAP_MS) return;
    if (clean === specRef.current) return;
    specRef.current = clean;
    if (specTimerRef.current) clearTimeout(specTimerRef.current);
    specTimerRef.current = setTimeout(() => {
      specTimerRef.current = null;
      if (!autoRef.current || limitHitRef.current) return;
      if (Date.now() - lastAutoRef.current < MIN_GAP_MS) return;
      lastSpecRef.current = clean;
      void ask(clean, "auto");
    }, SPEC_WAIT_MS);
  }

  const post = useCallback(
    async (action: string, body: Record<string, any> = {}) => {
      const res = await fetch(`/api/session/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: sessionId, ...body }),
      });
      const json = await res.json().catch(() => ({}));
      return { ok: res.ok, json };
    },
    [sessionId],
  );

  const commitLine = useCallback(
    (text: string, speaker?: Speaker) => {
      const clean = text.trim();
      if (!clean) return;
      setLines((l) => [...l, { at: Date.now(), text: clean, speaker }]);
      setInterim("");
      post("transcript", { text: clean, speaker });

      if (!autoRef.current) return;

      // A final line replaces any pending interim guess.
      if (specTimerRef.current) {
        clearTimeout(specTimerRef.current);
        specTimerRef.current = null;
      }
      specRef.current = null;

      // If a speculative answer already covered this line, don't ask twice.
      const spec = lastSpecRef.current;
      lastSpecRef.current = null;
      if (spec) {
        const norm = (s: string) =>
          s.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
        const a = norm(spec);
        const b = norm(clean);
        const head = Math.min(24, a.length, b.length);
        if (
          head > 8 &&
          (a.startsWith(b.slice(0, head)) || b.startsWith(a.slice(0, head)))
        ) {
          return;
        }
      }

      if (!maybeQuestion(clean)) return;
      if (Date.now() - lastAutoRef.current >= MIN_GAP_MS)
        void ask(clean, "auto");
      else pendingRef.current = clean;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [post],
  );

  function applyQuota(answers: any) {
    if (!answers) return;
    setAnswersUsed(answers.used);
    setAnswersLimit(answers.limit);
    if (Array.isArray(answers.list)) setSavedAnswers(answers.list);
  }

  async function loadAnswers() {
    try {
      const res = await fetch(`/api/session?id=${sessionId}`);
      if (!res.ok) return;
      const j = await res.json();
      applyQuota(j.answers);
    } catch {}
  }

  function addTimingSample(ttftMs: number | null, totalMs: number) {
    setTimingStats((s) => ({
      count: s.count + 1,
      ttftCount: s.ttftCount + (ttftMs != null ? 1 : 0),
      sumTtft: s.sumTtft + (ttftMs ?? 0),
      sumTotal: s.sumTotal + totalMs,
    }));
  }

  async function ask(q: string, source: "auto" | "manual" = "manual") {
    const question = q.trim();
    if (!question) return;
    // claims the slot immediately so a duplicate cannot start too
    lastAutoRef.current = Date.now();
    setBusy(true);
    setAnswer("");
    setProvider("");
    setTiming(null);
    const startedAt = performance.now();

    const res = await fetch(`/api/session/answer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: sessionId,
        question,
        stream: true,
        source,
        model: sessionModel || undefined,
        language: sessionLanguage || undefined,
      }),
    });

    if (!res.ok || !res.body) {
      const json = await res.json().catch(() => ({}) as any);
      setBusy(false);
      if (json.error === "out-of-minutes") {
        setBlocked("minutes");
        void stopAll();
      } else if (json.error === "answer-limit") {
        limitHitRef.current = true;
        applyQuota(json.answers);
        setBlocked("answers");
      } else {
        setNotice(json.error || "Could not reach the answer model.");
      }
      return;
    }

    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("ndjson")) {
      const json: any = await res.json();
      setBusy(false);
      applyQuota(json.answers);
      setAnswer(json.answer || "");
      setProvider(`${json.provider} · ${json.model}`);
      const totalMs =
        json.timing?.totalMs ?? Math.round(performance.now() - startedAt);
      setTiming({ ttftMs: json.timing?.ttftMs ?? null, totalMs });
      addTimingSample(json.timing?.ttftMs ?? null, totalMs);
      setQuestion("");
      void loadAnswers();
      return;
    }

    // stream the answer so words appear as the model produces them
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let acc = "";
    let firstDeltaMs: number | null = null;
    let serverTtft: number | null = null;
    let serverTotal: number | null = null;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.type === "meta") {
          setProvider(`${msg.provider} · ${msg.model}`);
          applyQuota(msg.answers);
        } else if (msg.type === "delta") {
          if (firstDeltaMs === null) {
            firstDeltaMs = Math.round(performance.now() - startedAt);
            setTiming({ ttftMs: firstDeltaMs, totalMs: firstDeltaMs });
            setLastTtft(firstDeltaMs);
          }
          acc += msg.text;
          setBusy(false);
          setAnswer(acc);
        } else if (msg.type === "timing") {
          serverTtft = msg.ttftMs ?? null;
          serverTotal = msg.totalMs ?? null;
        }
      }
    }
    setBusy(false);
    if (!acc) setNotice("The answer came back empty.");

    const totalMs =
      serverTotal ?? Math.round(performance.now() - startedAt);
    const ttftMs = serverTtft ?? firstDeltaMs;
    setTiming({ ttftMs, totalMs });
    setLastTtft(ttftMs);
    addTimingSample(ttftMs, totalMs);
    setQuestion("");
    void loadAnswers();
  }

  /* ------------------------------------------------------- audio pipe */
  function toPcm16(input: Float32Array, sampleRate: number): ArrayBuffer {
    const target = 16000;
    if (sampleRate === target) {
      const out = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        out[i] = Math.max(-1, Math.min(1, input[i])) * 0x7fff;
      }
      return out.buffer;
    }
    const ratio = sampleRate / target;
    const len = Math.floor(input.length / ratio);
    const out = new Int16Array(len);
    for (let i = 0; i < len; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = start; j < end; j++) sum += input[j];
      const avg = sum / Math.max(1, end - start);
      out[i] = Math.max(-1, Math.min(1, avg)) * 0x7fff;
    }
    return out.buffer;
  }

  function startMeterLoop() {
    if (levelRef.current) clearInterval(levelRef.current);
    const buf = new Uint8Array(1024);
    levelRef.current = setInterval(() => {
      let tab = 0;
      let mic = 0;
      for (const meter of metersRef.current) {
        meter.analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        if (meter.kind === "tab") tab = Math.max(tab, rms);
        else mic = Math.max(mic, rms);
      }
      setTabLevel((prev) => (metersRef.current.some((m) => m.kind === "tab") ? tab : prev));
      setMicLevel((prev) => (metersRef.current.some((m) => m.kind === "mic") ? mic : prev));
      if (tab > HEARD_LEVEL) setTabHeard(true);
      if (mic > HEARD_LEVEL) setMicHeard(true);
    }, 100);
  }

  function stopMeterLoop() {
    if (levelRef.current) {
      clearInterval(levelRef.current);
      levelRef.current = null;
    }
    metersRef.current = [];
    setTabLevel(0);
    setMicLevel(0);
  }

  async function startTestTone() {
    if (testTone) return;
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ctx: AudioContext = new Ctx();
    try {
      await ctx.resume();
    } catch {}
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = 880;
    const gain = ctx.createGain();
    gain.gain.value = 0.25;
    osc.connect(gain);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    gain.connect(analyser);
    const meter: Meter = { kind: "mic", analyser };
    toneMeterRef.current = meter;
    metersRef.current = [...metersRef.current, meter];
    const sp = ctx.createScriptProcessor(4096, 1, 1);
    sp.onaudioprocess = (ev) => {
      if (!sinkRef.current) return;
      sinkRef.current(
        toPcm16(ev.inputBuffer.getChannelData(0), ctx.sampleRate),
        "mic",
      );
    };
    gain.connect(sp);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    sink.connect(ctx.destination);
    sp.connect(sink);
    osc.start();
    toneCtxRef.current = ctx;
    toneOscRef.current = osc;
    setTestTone(true);
    if (!levelRef.current) startMeterLoop();
  }

  function stopTestTone() {
    try {
      toneOscRef.current?.stop();
    } catch {}
    toneOscRef.current = null;
    const ctx = toneCtxRef.current;
    toneCtxRef.current = null;
    if (ctx) void ctx.close();
    const meter = toneMeterRef.current;
    toneMeterRef.current = null;
    if (meter) metersRef.current = metersRef.current.filter((m) => m !== meter);
    setTestTone(false);
  }

  async function setupAudio(): Promise<boolean> {
    setSettingUp(true);
    setAudioError("");
    setSetupError("");
    setNotice("");
    stopCapture();
    setTabHeard(false);
    setMicHeard(false);

    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ctx: AudioContext = new Ctx();
    try {
      await ctx.resume();
    } catch {}


    const problems: string[] = [];
    const streams: MediaStream[] = [];
    // Each source is kept separate so transcript lines can say who spoke:
    // the shared tab is the interviewer, the microphone is you.
    const tagged: { node: AudioNode; kind: "tab" | "mic" }[] = [];
    const meters: Meter[] = [];

    const canShareTab =
      !isMobile && typeof navigator.mediaDevices?.getDisplayMedia === "function";
    if (canShareTab) {
      try {
        const display = await withTimeout(
          navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }),
          60_000,
          stopStream,
        );
        const audioTracks = display.getAudioTracks();
        if (audioTracks.length) {
          streams.push(display);
          const node = ctx.createMediaStreamSource(new MediaStream(audioTracks));
          tagged.push({ node, kind: "tab" });
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 2048;
          node.connect(analyser);
          meters.push({ kind: "tab", analyser });
        } else {
          display.getTracks().forEach((t) => t.stop());
          problems.push(
            "the tab was shared without audio — tick “Also share tab audio” in the picker",
          );
        }
      } catch (err: any) {
        problems.push(
          err?.name === "TimeoutError"
            ? "the tab picker was left open — choose a tab and tick “Also share tab audio”"
            : "the tab/screen share was cancelled",
        );
      }
    }

    let micStream: MediaStream | null = null;
    try {
      try {
        micStream = await withTimeout(
          navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1,
            },
          }),
          45_000,
          stopStream,
        );
      } catch (first: any) {
        // "Overconstrained" is worth a second, plainer attempt. A timeout or a
        // denial is not: asking twice just leaves the user waiting again.
        if (first?.name !== "OverconstrainedError") throw first;
        micStream = await withTimeout(
          navigator.mediaDevices.getUserMedia({ audio: true }),
          45_000,
          stopStream,
        );
      }
      streams.push(micStream!);
      const node = ctx.createMediaStreamSource(micStream!);
      tagged.push({ node, kind: "mic" });
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      node.connect(analyser);
      meters.push({ kind: "mic", analyser });
    } catch (err: any) {
      problems.push(
        err?.name === "TimeoutError"
          ? "the browser never answered the microphone prompt — approve it (or check the site's permissions) and press Allow access again"
          : err?.name === "NotAllowedError"
            ? "microphone access is blocked — allow it in the browser's site settings, then press Allow access again"
            : `microphone failed: ${err?.name || "Error"}${err?.message ? ` — ${err.message}` : ""}`,
      );
    }

    if (!tagged.length) {
      await ctx.close();
      setSettingUp(false);
      setCaptureReady(false);
      setHasTab(false);
      setHasMic(false);
      const msg = problems.join("; ") || "No audio source available.";
      setAudioError(msg);
      setSetupError(msg);
      return false;
    }

    const sink = ctx.createGain();
    sink.gain.value = 0;
    sink.connect(ctx.destination);

    const processors: AudioNode[] = [];
    // Prefer AudioWorklet (modern, low-latency, not deprecated). Fall back to
    // ScriptProcessor if AudioWorklet is unavailable or fails to load.
    let useWorklet = typeof ctx.audioWorklet !== "undefined";
    if (useWorklet) {
      try {
      const workletCode = `
        class PcmProcessor extends AudioWorkletProcessor {
          constructor() {
            super();
            this.buf = new Float32Array(4096);
            this.n = 0;
          }
          process(inputs) {
            const ch = inputs && inputs[0] && inputs[0][0];
            if (!ch) return true;
            for (let i = 0; i < ch.length; i++) {
              this.buf[this.n++] = ch[i];
              if (this.n >= this.buf.length) {
                this.port.postMessage(this.buf.slice());
                this.n = 0;
              }
            }
            return true;
          }
        }
        registerProcessor('pcm-processor', PcmProcessor);
      `;
      const blob = new Blob([workletCode], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      // One worklet per source, so every buffer carries its origin.
      for (const source of tagged) {
        const node = new AudioWorkletNode(ctx, "pcm-processor");
        node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
          if (!sinkRef.current) return; // still in the check step: don't send audio
          sinkRef.current(toPcm16(ev.data, ctx.sampleRate), source.kind);
        };
        source.node.connect(node);
        node.connect(sink);
        processors.push(node);
      }
      } catch (err: any) {
        useWorklet = false;
        problems.push(
          `AudioWorklet failed: ${err?.name || "Error"}${err?.message ? ` — ${err.message}` : ""}`,
        );
      }
    }
    if (!processors.length) {
      // Old ScriptProcessor fallback mixes the sources, so lines are unlabelled.
      const sp = ctx.createScriptProcessor(4096, 1, 1);
      sp.onaudioprocess = (ev) => {
        if (!sinkRef.current) return;
        sinkRef.current(
          toPcm16(ev.inputBuffer.getChannelData(0), ctx.sampleRate),
          "mix",
        );
      };
      tagged.forEach((s) => s.node.connect(sp));
      sp.connect(sink);
      processors.push(sp);
    }

    const tab = meters.some((m) => m.kind === "tab");
    const mic = meters.some((m) => m.kind === "mic");

    metersRef.current = meters;
    stopCaptureRef.current = () => {
      try {
        for (const processor of processors) {
          if ("port" in processor) {
            (processor as AudioWorkletNode).port.close();
          }
          processor.disconnect();
        }
      } catch {}
      streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      void ctx.close();
    };

    setHasTab(tab);
    setHasMic(mic);
    setCaptureReady(tab || mic);
    setSettingUp(false);
    const msg = problems.join("; ");
    setAudioError(msg);
    setSetupError(msg);
    startMeterLoop();
    return true;
  }

  function stopCapture() {
    if (levelRef.current) stopMeterLoop();
    stopCaptureRef.current?.();
    stopCaptureRef.current = null;
    sinkRef.current = null;
    setCaptureReady(false);
    setHasTab(false);
    setHasMic(false);
  }

  /**
   * Streams audio straight from the browser to Deepgram. The socket is opened
   * with a short-lived token from /api/asr/token, so there is no WebSocket
   * proxy in the app.
   */
  async function connectDirect(attempt: number) {
    if (!directRef.current) return;
    setAsrState(attempt === 0 ? "connecting" : "reconnecting");

    let cfg: { url: string; token: string };
    try {
      const res = await fetch("/api/asr/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: sessionId }),
      });
      if (!directRef.current) return;
      if (res.status === 402) {
        directRef.current = false;
        setBlocked("minutes");
        void stopAll();
        return;
      }
      if (!res.ok) {
        const json = await res.json().catch(() => ({}) as any);
        throw new Error(json.error || String(res.status));
      }
      cfg = await res.json();
    } catch (err: any) {
      fallbackAsr(`token:${err?.message || "failed"}`);
      return;
    }
    if (!directRef.current) return;

    // Browsers cannot set handshake headers: Deepgram takes the token as the
    // WebSocket subprotocol, and as a query parameter if that is refused.
    const useQuery = attempt % 2 === 1;
    let ws: WebSocket;
    try {
      ws = useQuery
        ? new WebSocket(`${cfg.url}&access_token=${encodeURIComponent(cfg.token)}`)
        : new WebSocket(cfg.url, ["token", cfg.token]);
    } catch {
      ws = new WebSocket(`${cfg.url}&access_token=${encodeURIComponent(cfg.token)}`);
    }
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;
    let opened = false;

    ws.onopen = () => {
      opened = true;
      retriesRef.current = 0;
      sinkRef.current = (buf) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(buf);
      };
      runningRef.current = true;
      setRunning(true);
      setAsrState("connected");
    };

    ws.onmessage = (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type !== "Results") return;
      const text = (msg.channel?.alternatives?.[0]?.transcript || "").trim();
      if (!text) return;
      if (msg.is_final) {
        setLastFinalAt(Date.now());
        commitLine(text);
      } else {
        setInterim(text);
        setLastPartialAt(Date.now());
        maybeSpeculate(text);
      }
    };

    ws.onerror = () => setAsrState("error");

    ws.onclose = (ev) => {
      if (wsRef.current === ws) wsRef.current = null;
      sinkRef.current = null;
      setAsrState(`closed:${ev.code}`);
      if (!directRef.current) return;
      if (retriesRef.current < 3) {
        retriesRef.current += 1;
        setTimeout(() => void connectDirect(retriesRef.current), opened ? 400 : 0);
        return;
      }
      fallbackAsr(`closed:${ev.code}`);
    };
  }

  /* ------------------------------------------- rolling REST transcription */
  /*
   * Used when a tokened WebSocket is not available (Deepgram key that cannot
   * mint tokens) or the socket keeps dropping. Speech is cut at pauses and
   * each phrase is transcribed by /api/asr/chunk, which works in every
   * browser — including iOS Safari, which has no speech engine at all.
   */
  type Acc = {
    parts: Int16Array[];
    total: number;
    quiet: number;
    spoke: boolean;
  };
  const emptyAcc = (): Acc => ({ parts: [], total: 0, quiet: 0, spoke: false });
  // One accumulator per source: phrases from the mic and from the shared tab
  // must not merge, or a line could not be attributed to a speaker.
  const accsRef = useRef<Record<Source, Acc>>({
    tab: emptyAcc(),
    mic: emptyAcc(),
    mix: emptyAcc(),
  });
  const chunkQueueRef = useRef<{ samples: Int16Array; speaker?: Speaker }[]>(
    [],
  );
  const chunkBusyRef = useRef(false);
  const chunkModeRef = useRef(false);

  function resetChunk() {
    accsRef.current = { tab: emptyAcc(), mic: emptyAcc(), mix: emptyAcc() };
  }

  function enqueueChunk(samples: Int16Array, speaker?: Speaker) {
    if (chunkQueueRef.current.length > 3) chunkQueueRef.current.shift();
    chunkQueueRef.current.push({ samples, speaker });
    void drainChunks();
  }

  async function drainChunks() {
    if (chunkBusyRef.current) return;
    chunkBusyRef.current = true;
    try {
      while (chunkQueueRef.current.length && chunkModeRef.current) {
        const { samples, speaker } = chunkQueueRef.current.shift()!;
        try {
          const res = await fetch(`/api/asr/chunk?id=${sessionId}`, {
            method: "POST",
            headers: { "content-type": "application/octet-stream" },
            body: samples.buffer as ArrayBuffer,
          });
          if (res.status === 402) {
            chunkModeRef.current = false;
            setBlocked("minutes");
            void stopAll();
            return;
          }
          if (!res.ok) {
            // No usable server key: fall back to the browser engine.
            chunkModeRef.current = false;
            setAsrState(`chunk:${res.status}`);
            startBrowserAsr();
            return;
          }
          const json = await res.json();
          const text = String(json?.text || "").trim();
          if (text) commitLine(text, speaker);
        } catch {
          setAsrState("chunk-offline");
        }
      }
    } finally {
      chunkBusyRef.current = false;
    }
  }

  function pushAudio(samples: Int16Array, source: Source = "mix") {
    const acc = accsRef.current[source];
    acc.parts.push(samples);
    acc.total += samples.length;

    let sum = 0;
    for (let i = 0; i < samples.length; i += 4) {
      const v = samples[i] / 32768;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / Math.max(1, samples.length / 4));
    if (rms > 0.012) {
      acc.quiet = 0;
      acc.spoke = true;
    } else {
      acc.quiet += samples.length;
    }

    const done = acc.spoke && acc.quiet >= 7_200; // ~0.45 s of silence
    const tooLong = acc.total >= 64_000; // ~4 s without a pause
    if (!done && !tooLong) return;

    const parts = acc.parts;
    const total = acc.total;
    const spoke = acc.spoke;
    accsRef.current[source] = emptyAcc();
    if (!spoke || total < 6_400) return; // under 0.4 s: nothing to hear

    const merged = new Int16Array(total);
    let at = 0;
    for (const part of parts) {
      merged.set(part, at);
      at += part.length;
    }
    const speaker: Speaker | undefined =
      source === "mic" ? "you" : source === "tab" ? "them" : undefined;
    enqueueChunk(merged, speaker);
  }

  function startChunkedAsr() {
    chunkModeRef.current = true;
    resetChunk();
    setAsrMode("chunked");
    setAsrState("rolling");
    setNotice(
      "Transcribing in rolling mode: each phrase is sent as you pause, so text lands a second or two behind the speaker.",
    );
    // The banner is useful once, not for the whole call.
    window.setTimeout(() => {
      setNotice((n) =>
        n.startsWith("Transcribing in rolling mode") ? "" : n,
      );
    }, 7000);
    sinkRef.current = (buf, source) => pushAudio(new Int16Array(buf), source);
    runningRef.current = true;
    setRunning(true);
  }

  /** Picks the best transcription path still available. */
  function fallbackAsr(reason: string) {
    directRef.current = false;
    setAsrState(reason);
    if (!stopCaptureRef.current) {
      // No microphone pipeline yet (it failed earlier): nothing to send.
      startBrowserAsr();
      return;
    }
    startChunkedAsr();
  }

  function startBrowserAsr() {
    setAsrMode("browser");
    const SR =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SR) {
      setNotice(
        "This browser has no speech engine. Use Chrome, or add a Deepgram key that can mint browser tokens.",
      );
      return;
    }
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    // The call's language, not English by default: a Spanish call heard by an
    // en-US engine is the same noise as an English call heard by es-ES.
    rec.lang = browserLocaleFor(sessionLanguage);
    rec.onresult = (e: any) => {
      let interimText = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        if (result.isFinal) commitLine(result[0].transcript);
        else interimText += result[0].transcript;
      }
      if (interimText) {
        setInterim(interimText);
        maybeSpeculate(interimText);
      }
    };
    rec.onend = () => {
      // Only the engine we are still using may restart itself: after a language
      // change a fresh recogniser replaces this one, and two engines running
      // at once would commit every phrase twice.
      if (runningRef.current && recognitionRef.current === rec) {
        try {
          rec.start();
        } catch {}
      }
    };
    try {
      rec.start();
      recognitionRef.current = rec;
      runningRef.current = true;
      setRunning(true);
      setNotice(
        "Browser speech engine: microphone only, and accuracy is lower than Deepgram.",
      );
    } catch {
      setNotice("Could not start the browser speech engine.");
    }
  }

  async function stopAll() {
    directRef.current = false;
    if (specTimerRef.current) {
      clearTimeout(specTimerRef.current);
      specTimerRef.current = null;
    }
    specRef.current = null;
    chunkModeRef.current = false;
    chunkQueueRef.current = [];
    resetChunk();
    retriesRef.current = 0;
    runningRef.current = false;
    setRunning(false);
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {}
    recognitionRef.current = null;
    stopMockListen();
    stopMockVoice();
    sinkRef.current = null;
    try {
      wsRef.current?.close();
    } catch {}
    wsRef.current = null;
    stopCapture();
    setInterim("");
  }

  /**
   * Copy without ever leaving the button unresponsive. The hidden-textarea path
   * runs first because it is instant and never raises a clipboard-permission
   * prompt; the async Clipboard API is the fallback for browsers that have
   * dropped execCommand.
   */
  async function copyText(text: string): Promise<boolean> {
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.top = "0";
    field.style.left = "-9999px";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    field.setSelectionRange(0, text.length);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {}
    field.remove();
    if (ok) return true;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
    return false;
  }

  async function copyAnswer() {
    if (!answer) return;
    await copyText(answer);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  /** Replays the same role set-up in a fresh session, one tap after a call. */
  async function startAgain() {
    if (startingAgain) return;
    setStartingAgain(true);
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: title === "Call session" ? "Untitled call" : title,
          context: sessionContext,
          instructions: sessionInstructions,
          mode: sessionMode || undefined,
          model: sessionModel || undefined,
          language: sessionLanguage || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}) as any);
      if (res.ok && json.session?.id) {
        window.location.href = `/session?id=${json.session.id}`;
        return;
      }
      setNotice(
        json.error === "out-of-minutes"
          ? "No minutes left on this plan — see plans to keep going."
          : json.error || "Could not start a new call.",
      );
    } catch {
      setNotice("Could not start a new call.");
    }
    setStartingAgain(false);
  }

  /** Reads the interviewer's line out loud, in the call's language. */
  function speakMock(text: string) {
    const clean = (text || "").replace(/\s+/g, " ").trim();
    if (!mockVoice || !clean) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setNotice(
        "This browser has no voice. Read the question here, or switch to typing.",
      );
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const line = new SpeechSynthesisUtterance(clean);
      line.lang = browserLocaleFor(sessionLanguage || "English");
      line.rate = 1;
      line.onstart = () => setMockSpeaking(true);
      line.onend = () => setMockSpeaking(false);
      line.onerror = () => setMockSpeaking(false);
      window.speechSynthesis.speak(line);
    } catch {
      setMockSpeaking(false);
    }
  }

  function stopMockVoice() {
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    setMockSpeaking(false);
  }

  function stopMockListen() {
    const rec = mockRecRef.current;
    mockRecRef.current = null;
    try {
      rec?.stop();
    } catch {}
    setMockListening(false);
  }

  /**
   * Listens for one answer and puts the words in the answer box, where they can
   * be corrected before sending. The interviewer's voice is stopped first, so
   * the microphone cannot pick it up and echo it back.
   */
  function startMockListen() {
    const SR =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SR) {
      setNotice(
        "This browser cannot listen to a microphone. Type your answer instead.",
      );
      setMockVoice(false);
      return;
    }
    stopMockVoice();
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = browserLocaleFor(sessionLanguage || "English");
    const before = question.trim();
    let settled = "";
    rec.onresult = (e: any) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        if (result.isFinal) settled += ` ${result[0].transcript}`;
        else interim += ` ${result[0].transcript}`;
      }
      setQuestion(
        [before, settled.trim(), interim.trim()].filter(Boolean).join(" "),
      );
    };
    rec.onerror = (e: any) => {
      if (e?.error === "not-allowed" || e?.error === "service-not-allowed") {
        setNotice("The browser blocked the microphone. Type your answer instead.");
        setMockVoice(false);
      }
      mockRecRef.current = null;
      setMockListening(false);
    };
    rec.onend = () => {
      mockRecRef.current = null;
      setMockListening(false);
    };
    try {
      rec.start();
      mockRecRef.current = rec;
      setMockListening(true);
      setNotice("");
    } catch {
      setNotice("Could not start the microphone. Type your answer instead.");
    }
  }

  /**
   * One turn of a practice interview. The first call also starts the session,
   * so the candidate never has to find a microphone to begin.
   */
  async function mockTurn(text?: string) {
    if (mockBusy || mockDone) return;
    const said = (text ?? "").trim();

    if (status === "created") {
      const started = await post("start");
      if (!started.ok) {
        if (started.json.error === "out-of-minutes") setBlocked("minutes");
        else setNotice(started.json.error || "Could not start the practice call.");
        return;
      }
      setStatus("active");
      setRemaining(started.json.budget?.remainingSeconds ?? 0);
      startTicking();
    }

    setMockBusy(true);
    setNotice("");
    setQuestion("");
    if (said) {
      // Show the answer immediately; the server stores the same line.
      setLines((l) => [...l, { at: Date.now(), text: said, speaker: "you" }]);
    }
    try {
      const res = await fetch("/api/session/mock", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: sessionId, answer: said || undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice(json.error || "The interviewer did not answer.");
      } else {
        if (Array.isArray(json.transcript)) setLines(json.transcript);
        if (json.done) {
          setMockDone(true);
          stopMockListen();
          // Wrap the call up so the notes are written straight away.
          void stop();
        } else {
          speakMock(json.question || "");
        }
      }
    } catch {
      setNotice("Network error — the interviewer did not answer.");
    }
    setMockBusy(false);
  }

  /** Post-call notes: written once, then kept with the call. */
  async function generateNotes(force = false) {
    if (notesBusy) return;
    setNotesBusy(true);
    setNotesError("");
    try {
      const res = await fetch("/api/session/notes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: sessionId, force }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.notes) setNotes(json.notes);
      else setNotesError(json.error || "Could not write the notes.");
    } catch {
      setNotesError("Network error — could not write the notes.");
    }
    setNotesBusy(false);
  }

  /** Model and language changed mid-call; the session keeps them. */
  async function saveSettings(patch: { model?: string; language?: string }) {
    try {
      await post("settings", patch);
    } catch {}
    if (patch.language !== undefined) reloadTranscription();
  }

  /**
   * Make a language change reach the transcriber, not just the answers. The
   * socket bakes the language into its handshake, so it has to be reopened; the
   * rolling route reads the session on every phrase and needs nothing.
   */
  function reloadTranscription() {
    if (!runningRef.current) return;
    if (directRef.current && wsRef.current) {
      retriesRef.current = 0;
      try {
        wsRef.current.close();
      } catch {}
      return;
    }
    if (chunkModeRef.current) return;
    if (recognitionRef.current) {
      // Drop the old recogniser before stopping it so its onend cannot restart
      // it alongside the new one.
      const stale = recognitionRef.current;
      recognitionRef.current = null;
      try {
        stale.stop();
      } catch {}
      startBrowserAsr();
    }
  }

  async function askFollowup() {
    const q = followup.trim();
    if (!q || askingFollowup) return;
    setAskingFollowup(true);
    setAnswer("");
    await ask(q, "manual");
    setFollowup("");
    setAskingFollowup(false);
    void loadAnswers();
  }

  function downloadTranscript() {
    const text = lines
      .map((l) => {
        const at = new Date(l.at).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });
        const who = l.speaker === "you" ? "You:" : l.speaker === "them" ? "Interviewer:" : "";
        return `${at} ${who} ${l.text}`.replace(/\s+/g, " ").trim();
      })
      .join("\n");
    const blob = new Blob([`${title}\n\n${text}\n`], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(title || "sotto")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")}-transcript.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadNotes() {
    if (!notes) return;
    const blob = new Blob([`${title} — call notes\n\n${notes}\n`], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(title || "sotto")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")}-notes.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function startTicking() {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = setInterval(async () => {
      const { ok, json } = await post("tick");
      if (!ok) return;
      setRemaining(json.budget?.remainingSeconds ?? 0);
      if (json.sessionLimitSeconds)
        setSessionLimitSeconds(json.sessionLimitSeconds);
      if (json.budget) setUnlimited(Boolean(json.budget.unlimited));
      if (json.status !== "active" || (json.budget?.remainingSeconds ?? 0) <= 0) {
        setBlocked(
          (json.budget?.remainingSeconds ?? 0) <= 0 ? "minutes" : "interview",
        );
        void stopAll();
      }
    }, 5000);
  }

  async function start() {
    setBusy(true);
    setNotice("");

    if (asrPrefRef.current === "deepgram" && !stopCaptureRef.current) {
      const ready = await setupAudio();
      if (!ready) {
        setBusy(false);
        return;
      }
    }

    const { ok, json } = await post("start");
    if (!ok) {
      setBusy(false);
      if (json.error === "out-of-minutes") setBlocked("minutes");
      else setNotice(json.error || "Could not start the session.");
      return;
    }
    setStatus("active");
    setRemaining(json.budget.remainingSeconds);
    startTicking();
    if (asrPrefRef.current === "deepgram") {
      directRef.current = true;
      retriesRef.current = 0;
      void connectDirect(0);
    } else if (stopCaptureRef.current) {
      startChunkedAsr();
    } else {
      startBrowserAsr();
    }
    setBusy(false);
  }

  async function stop() {
    await stopAll();
    const { json } = await post("end");
    setStatus("ended");
    if (json?.transcript?.length) setLines(json.transcript);
  }

  // end the call if the tab is closed mid-session
  useEffect(() => {
    return () => {
      if (runningRef.current) {
        try {
          navigator.sendBeacon?.(
            "/api/session/end",
            new Blob([JSON.stringify({ id: sessionId })], {
              type: "application/json",
            }),
          );
        } catch {}
        runningRef.current = false;
      }
      stopCaptureRef.current?.();
      stopMockListen();
      stopMockVoice();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const mm = Math.floor(remaining / 60);
  const ss = String(remaining % 60).padStart(2, "0");
  const askedCount = lines.filter((l) => l.speaker === "them").length;
  const live = running || status === "active";
  const showSetup = !live && status !== "ended";
  const callHeard = hasTab ? tabHeard : micHeard;
  const silent = captureReady && !tabHeard && !micHeard;

  const sessionLimitMin =
    sessionLimitSeconds > 0 ? Math.round(sessionLimitSeconds / 60) : null;

  const blockedCopy =
    blocked === "minutes"
      ? {
          pill: "minutes used up",
          title: "That's the end of your minutes",
          body: `You have used every minute on this plan. A plan from ${formatPrice(planPrice(PLANS.daily, currency), currency)} a day gives you unlimited calls of up to ${PLANS.daily.sessionMinutes} minutes — your transcript is saved either way.`,
        }
      : blocked === "interview"
        ? {
            pill: "call time limit reached",
            title: sessionLimitMin
              ? `That's ${sessionLimitMin} minutes on this call`
              : "That's the time limit for this call",
            body: `One call can run for up to ${
              sessionLimitMin ?? "this plan's limit"
            } minutes. Start a new session to keep going${
              remaining > 0
                ? ` — ${Math.floor(remaining / 60)} minutes left on your plan`
                : ""
            }.`,
          }
        : {
            pill: "free answers used up",
            title: `That's all ${answersLimit ?? 20} answers for this call`,
            body: `Each free call includes ${
              answersLimit ?? 20
            } suggested answers. Subscribe for unlimited answers within your minutes — your transcript is saved either way.`,
          };

  /* Controls that live on the divider, so they stay reachable mid-call. */
  const dockControls = (
    <>
      <button
        type="button"
        className={autoAnswer ? "dock-chip dock-chip-on" : "dock-chip"}
        onClick={() => setAutoAnswer((v) => !v)}
        aria-pressed={autoAnswer}
      >
        <span className="dot" aria-hidden="true" />
        Auto answer {autoAnswer ? "on" : "off"}
      </button>
      <button
        type="button"
        className="dock-chip"
        disabled={busy || lines.length === 0}
        onClick={() => {
          const last = lines[lines.length - 1];
          if (last) void ask(last.text);
        }}
      >
        Answer last
      </button>
      <span className="dock-state small muted">
        {busy && status === "active"
          ? "drafting…"
          : answer
            ? "answer ready"
            : running
              ? "listening…"
              : status}
      </span>
    </>
  );

  return (
    <div className="live-shell">
      <header className="live-head">
        <Link
          href="/dashboard"
          className="icon-btn"
          aria-label="Back to dashboard"
          title="Back to dashboard"
        >
          ←
        </Link>
        <div className="live-head-title">
          <strong>{title}</strong>
          <span>
            <span className={live ? "pill pill-live" : "pill"} style={{ padding: "1px 7px", marginRight: 6 }}>
              {live ? (isMock ? "in practice" : "listening") : status}
            </span>
            {isMock
              ? "practice interview"
              : asrMode === "deepgram"
                ? "Deepgram stream"
                : asrMode === "chunked"
                  ? "Deepgram rolling"
                  : "Browser speech"}
            {answersLimit !== null && !isMock
              ? ` · ${answersUsed}/${answersLimit} answers`
              : ""}
          </span>
        </div>
        <div className={`timer ${!unlimited && remaining < 120 ? "low" : ""}`}>
          {unlimited ? "∞" : `${mm}:${ss}`}
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setMenuOpen((o) => !o)}
          aria-label="Call settings and shortcuts"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          title="Settings and shortcuts"
          style={{ fontSize: 15 }}
        >
          ⚙
        </button>
        <ThemeToggle />
        {live ? (
          <button className="btn btn-danger" onClick={stop}>
            End
          </button>
        ) : null}
      </header>

      {menuOpen ? (
        <div
          className="live-menu"
          role="dialog"
          aria-label="Call settings and shortcuts"
        >
          <div
            className="row"
            style={{ justifyContent: "space-between", marginBottom: 10 }}
          >
            <strong style={{ fontSize: 13 }}>This call</strong>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setMenuOpen(false)}
              aria-label="Close settings"
              style={{ fontSize: 12, width: 28, height: 28 }}
            >
              ✕
            </button>
          </div>
          <label className="field" style={{ marginBottom: 10 }}>
            <span>Answer model</span>
            <select
              value={sessionModel}
              onChange={(e) => {
                setSessionModel(e.target.value);
                void saveSettings({ model: e.target.value });
              }}
            >
              <option value="">Provider default (fastest)</option>
              {MODELS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ marginBottom: 12 }}>
            <span>Language</span>
            <select
              value={sessionLanguage}
              onChange={(e) => {
                setSessionLanguage(e.target.value);
                void saveSettings({ language: e.target.value });
              }}
            >
              <option value="">Match the call</option>
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            <span className="small muted" style={{ marginTop: 6 }}>
              Transcription and answers both follow this. Switching mid-call
              reconnects the transcriber.
            </span>
          </label>
          <div className="notes-head" style={{ marginBottom: 6 }}>
            Shortcuts
          </div>
          <ul className="shortcuts">
            <li>
              <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Enter</kbd> answer the last
              thing said
            </li>
            <li>
              <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>C</kbd> copy the current
              answer
            </li>
            <li>
              <kbd>Esc</kbd> close this panel
            </li>
          </ul>
          <p className="small muted" style={{ margin: "8px 0 0" }}>
            On a Mac, use ⌘ instead of Ctrl.
          </p>
        </div>
      ) : null}

      <div
        ref={bodyRef}
        className={showSetup ? "live-body single" : "live-body"}
        style={
          answerH
            ? ({ "--answer-h": `${answerH}px` } as React.CSSProperties)
            : undefined
        }
      >
        <section className="pane">
          {notice ? (
            <div className="notice" style={{ marginBottom: 14 }}>
              {notice}
            </div>
          ) : null}

          {showSetup && isMock ? (
            <>
              <h2 style={{ fontSize: 19 }}>Practice interview</h2>
              <p className="small" style={{ marginBottom: 14 }}>
                Sotto plays the interviewer. It asks {MOCK_TURNS} questions drawn
                from your résumé and the job description, and written notes follow
                at the end. Answer out loud or by typing — your choice.
              </p>
              <div className="row" style={{ gap: 8, marginBottom: 4 }}>
                <button
                  type="button"
                  className={mockVoice ? "btn btn-primary" : "btn"}
                  aria-pressed={mockVoice}
                  onClick={() => setMockVoice(true)}
                  style={{ minHeight: 38, fontSize: 13 }}
                >
                  🎤 Speak my answers
                </button>
                <button
                  type="button"
                  className={mockVoice ? "btn" : "btn btn-primary"}
                  aria-pressed={!mockVoice}
                  onClick={() => {
                    setMockVoice(false);
                    stopMockVoice();
                    stopMockListen();
                  }}
                  style={{ minHeight: 38, fontSize: 13 }}
                >
                  ⌨ Type my answers
                </button>
              </div>
              <div className="setup-card">
                <div className="setup-row">
                  <div className="setup-row-main">
                    <strong>{title}</strong>
                    <span className="small muted">
                      {MOCK_TURNS} questions · {sessionModel || "default model"}
                      {sessionLanguage ? ` · ${sessionLanguage}` : ""}
                    </span>
                  </div>
                  <span className="pill">practice</span>
                </div>
              </div>
              <button
                className="btn btn-primary btn-block"
                style={{ marginTop: 14 }}
                onClick={() => void mockTurn()}
                disabled={mockBusy}
              >
                {mockBusy ? "Getting the first question…" : "Start practice"}
              </button>
              <p className="small muted" style={{ margin: "12px 0 0" }}>
                {callsLimit !== null
                  ? `${callsUsed} of ${callsLimit} free calls used · ${
                      sessionLimitMin ?? FREE_SESSION_MINUTES
                    } minutes each`
                  : `Unlimited calls · ${
                      sessionLimitMin ?? PAID_SESSION_MINUTES
                    } minutes per call`}
              </p>
            </>
          ) : null}

          {showSetup && !isMock ? (
            <>
              <h2 style={{ fontSize: 19 }}>Start your call</h2>
              <p className="small" style={{ marginBottom: 14 }}>
                {isMobile
                  ? "Check the microphone, then connect. Sotto listens from your phone and never joins the call."
                  : "Share the meeting tab with its audio, then connect. Sotto never joins the call."}
              </p>

              <div className="setup-card">
                <div className="setup-row">
                  <div className="setup-row-main">
                    <strong>Session</strong>
                    <span className="small muted">
                      {title}
                      {sessionModel ? ` · ${sessionModel}` : ""} ·{" "}
                      {sessionLimitMin ?? FREE_SESSION_MINUTES} min
                    </span>
                  </div>
                </div>

                <div className="setup-row">
                  <div className="setup-row-main">
                    <strong>Microphone</strong>
                    <span className="small muted">
                      {captureReady
                        ? hasMic
                          ? "Allowed — your voice is being picked up"
                          : "Not connected — only the call tab is heard"
                        : settingUp
                          ? "Waiting for permission…"
                          : "Captures your voice"}
                    </span>
                  </div>
                  {captureReady ? (
                    <span className="pill pill-live">✓ ready</span>
                  ) : (
                    <button
                      className="btn"
                      onClick={setupAudio}
                      disabled={settingUp}
                    >
                      {settingUp ? "Waiting…" : "Allow access"}
                    </button>
                  )}
                </div>

                {hasTab ? (
                  <div className="setup-row">
                    <div className="setup-row-main">
                      <strong>Call audio</strong>
                      <span className="small muted">
                        The shared tab — the other side of the call
                      </span>
                    </div>
                    <span className={tabHeard ? "pill pill-live" : "pill"}>
                      {tabHeard ? "✓ hearing it" : "waiting…"}
                    </span>
                  </div>
                ) : null}

                {captureReady ? (
                  <div className="setup-tests">
                    <div className="meter-row">
                      <span>Your microphone</span>
                      <div className="meter">
                        <i style={{ width: `${meterWidth(micLevel)}%` }} />
                      </div>
                      <span>{hasMic ? `${meterWidth(micLevel)}%` : "—"}</span>
                    </div>
                    {hasTab ? (
                      <div className="meter-row">
                        <span>Call audio</span>
                        <div className="meter">
                          <i style={{ width: `${meterWidth(tabLevel)}%` }} />
                        </div>
                        <span>{`${meterWidth(tabLevel)}%`}</span>
                      </div>
                    ) : null}
                    <p className="small" style={{ margin: "8px 0 0" }}>
                      {hasTab && tabHeard
                        ? "We can hear the call. Say one sentence to check your own level."
                        : micHeard
                          ? "We can hear your microphone. Say a sentence to check the level."
                          : silent
                            ? "Nothing heard yet — say something, or check “Also share tab audio”."
                            : "Say a sentence: the bar should move."}
                    </p>
                    <button
                      className="btn btn-ghost"
                      onClick={testTone ? stopTestTone : startTestTone}
                      style={{
                        marginTop: 4,
                        minHeight: 32,
                        fontSize: 12.5,
                        padding: "0 8px",
                      }}
                    >
                      {testTone ? "Stop test tone" : "Play a test tone instead"}
                    </button>
                  </div>
                ) : null}
              </div>

              {audioError ? (
                <p className="error" style={{ marginTop: 10 }}>
                  {audioError}
                </p>
              ) : null}

              <button
                className="btn btn-primary btn-block"
                style={{ marginTop: 14 }}
                onClick={start}
                disabled={busy || settingUp || !captureReady}
              >
                {busy
                  ? "Starting…"
                  : captureReady
                    ? "Start listening"
                    : "Allow the microphone to start"}
              </button>

              {audioError ? (
                <button
                  className="btn btn-ghost btn-block"
                  style={{ marginTop: 8 }}
                  onClick={start}
                  disabled={busy}
                >
                  Continue without audio setup
                </button>
              ) : null}

              <p className="small muted" style={{ margin: "12px 0 0" }}>
                {callsLimit !== null
                  ? `${callsUsed} of ${callsLimit} free calls used · ${
                      sessionLimitMin ?? FREE_SESSION_MINUTES
                    } minutes each`
                  : `Unlimited calls · ${
                      sessionLimitMin ?? PAID_SESSION_MINUTES
                    } minutes per call`}
              </p>

              <details className="how">
                <summary>How it works</summary>
                {isMobile ? (
                  <ol className="steps">
                    <li>
                      <span className="n">1</span>
                      <span>
                        Press <b>Allow access</b> above and accept the microphone
                        prompt.
                      </span>
                    </li>
                    <li>
                      <span className="n">2</span>
                      <span>
                        Hold the phone near the call (or use the phone's speaker)
                        so the microphone can hear the interviewer.
                      </span>
                    </li>
                    <li>
                      <span className="n">3</span>
                      <span>
                        Watch the <b>Your microphone</b> meter move, then press{" "}
                        <b>Start listening</b>.
                      </span>
                    </li>
                  </ol>
                ) : (
                  <ol className="steps">
                    <li>
                      <span className="n">1</span>
                      <span>
                        Press <b>Allow access</b> above.
                      </span>
                    </li>
                    <li>
                      <span className="n">2</span>
                      <span>
                        In the picker choose the <b>meeting tab</b> (Zoom, Meet,
                        Teams — whichever is running the call) and tick{" "}
                        <b>“Also share tab audio”</b> at the bottom left.
                      </span>
                    </li>
                    <li>
                      <span className="n">3</span>
                      <span>
                        Have the other person talk, or play any sound in that tab,
                        and watch the <b>Call audio</b> meter move.
                      </span>
                    </li>
                  </ol>
                )}
              </details>
            </>
          ) : null}

          {status === "ended" ? (
            <div className="card" style={{ marginBottom: 16 }}>
              <span className="pill">session ended</span>
              <p className="small" style={{ margin: "10px 0 12px" }}>
                {isMock
                  ? "That's the end of the practice interview — read the notes below, then go again with the same résumé."
                  : "This session is finished — the transcript stays below. Start a new one from the dashboard to keep going."}
              </p>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={startAgain}
                  disabled={startingAgain}
                >
                  {startingAgain
                    ? "Starting…"
                    : isMock
                      ? "Practice again"
                      : "New call, same notes"}
                </button>
                <Link href="/dashboard" className="btn">
                  Back to dashboard
                </Link>
              </div>
            </div>
          ) : null}

          {status === "ended" ? (
            <div className="card" style={{ marginBottom: 16 }}>
              <div
                className="row"
                style={{ justifyContent: "space-between", marginBottom: 8 }}
              >
                <strong style={{ fontSize: 14 }}>Call notes</strong>
                {notes ? (
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ minHeight: 28, fontSize: 12, padding: "0 8px" }}
                      onClick={async () => {
                        await copyText(notes);
                        setCopiedNotes(true);
                        window.setTimeout(() => setCopiedNotes(false), 1600);
                      }}
                    >
                      {copiedNotes ? "Copied ✓" : "Copy"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ minHeight: 28, fontSize: 12, padding: "0 8px" }}
                      onClick={downloadNotes}
                    >
                      Download
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ minHeight: 28, fontSize: 12, padding: "0 8px" }}
                      onClick={() => void generateNotes(true)}
                      disabled={notesBusy}
                    >
                      {notesBusy ? "Writing…" : "Rewrite"}
                    </button>
                  </div>
                ) : null}
              </div>
              {notesBusy && !notes ? (
                <p className="small muted" style={{ margin: 0 }}>
                  Writing key points, gaps and next steps…
                </p>
              ) : null}
              {notes ? <NotesMarkdown text={notes} /> : null}
              {notesError ? <p className="error small">{notesError}</p> : null}
              {!notes && !notesBusy ? (
                <div className="row" style={{ gap: 8, alignItems: "center" }}>
                  <p className="small" style={{ margin: 0, flex: 1 }}>
                    Key points, what went well, gaps and next steps — written from
                    this call.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ minHeight: 34, fontSize: 13 }}
                    onClick={() => void generateNotes(false)}
                  >
                    Write notes
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {status === "ended" && savedAnswers.length > 0 ? (
            <div className="card" style={{ marginBottom: 16 }}>
              <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                <strong style={{ fontSize: 14 }}>
                  Suggested answers ({savedAnswers.length})
                </strong>
                <span className="small muted">saved with this call</span>
              </div>
              <div className="stack" style={{ gap: 10 }}>
                {savedAnswers.map((a) => (
                  <div
                    key={a.id}
                    style={{
                      border: "1px solid var(--border, #e5e7eb)",
                      borderRadius: 8,
                      padding: 10,
                    }}
                  >
                    <div className="small muted" style={{ marginBottom: 4 }}>
                      {a.source === "auto" ? "auto" : "manual"} ·{" "}
                      {new Date(a.created_at).toLocaleTimeString()}
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
                      {a.question}
                    </div>
                    <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>
                      {a.answer}
                    </div>
                    <div className="row" style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ minHeight: 28, fontSize: 12, padding: "0 8px" }}
                        onClick={async () => {
                          await copyText(a.answer);
                          setCopiedId(a.id);
                          window.setTimeout(
                            () => setCopiedId((id) => (id === a.id ? null : id)),
                            1600,
                          );
                        }}
                      >
                        {copiedId === a.id ? "Copied ✓" : "Copy"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {status === "ended" ? (
            <div className="card" style={{ marginBottom: 16 }}>
              <strong style={{ fontSize: 14 }}>Ask AI about this call</strong>
              <p className="small muted" style={{ margin: "6px 0 10px" }}>
                Follow-up questions grounded in the transcript and your notes.
              </p>
              <div className="row" style={{ gap: 8 }}>
                <input
                  className="search"
                  value={followup}
                  onChange={(e) => setFollowup(e.target.value)}
                  placeholder="e.g. Summarise what went well…"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && followup.trim() && !askingFollowup) {
                      e.preventDefault();
                      void askFollowup();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={askingFollowup || !followup.trim()}
                  onClick={() => void askFollowup()}
                >
                  {askingFollowup ? "…" : "Ask"}
                </button>
              </div>
              {answer ? (
                <div
                  style={{ marginTop: 10, fontSize: 13, whiteSpace: "pre-wrap" }}
                >
                  {answer}
                </div>
              ) : null}
            </div>
          ) : null}

          {!showSetup && lines.length === 0 && !interim ? (
            <p className="small">
              Transcript appears here as the conversation happens.
            </p>
          ) : null}

          {!showSetup && lines.length > 0 ? (
            <div className="transcript-tools">
              <span className="small muted">
                {lines.length} {lines.length === 1 ? "line" : "lines"}
              </span>
              <button
                className="btn btn-ghost"
                onClick={downloadTranscript}
                style={{ minHeight: 32, fontSize: 12.5, padding: "0 10px" }}
              >
                Download transcript
              </button>
            </div>
          ) : null}

          {lines.map((l, i) => (
            <div className="line" key={`${l.at}-${i}`}>
              <time>
                {l.speaker ? (
                  <span
                    className={
                      l.speaker === "you" ? "who who-you" : "who who-them"
                    }
                  >
                    {l.speaker === "you" ? "You" : "Interviewer"}
                  </span>
                ) : null}
                {new Date(l.at).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </time>
              {l.text}
            </div>
          ))}
          {interim ? <div className="interim">{interim}</div> : null}
          <div ref={transcriptEndRef} />
        </section>

        {showSetup ? null : (
          <div className="live-split">
            <div
              className="live-split-grip"
              role={isMobile ? "separator" : undefined}
              tabIndex={isMobile ? 0 : undefined}
              aria-orientation={isMobile ? "horizontal" : undefined}
              aria-label="Resize the transcript and answer panels"
              onPointerDown={startResize}
              onPointerMove={moveResize}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              onKeyDown={nudgeResize}
            />
            <div className="live-split-bar">
              {isMock ? (
                <>
                  <span className="dock-chip" aria-live="polite">
                    {mockDone
                      ? "practice complete"
                      : mockBusy
                        ? "interviewer is thinking…"
                        : `${Math.min(askedCount + 1, MOCK_TURNS)} of ${MOCK_TURNS} questions`}
                  </span>
                  <button
                    type="button"
                    className="dock-chip"
                    onClick={() => void stop()}
                  >
                    End practice
                  </button>
                </>
              ) : (
                dockControls
              )}
            </div>
          </div>
        )}

        {showSetup ? null : (
        <section className="pane">
          {isMock ? null : (
          <div className="row dock-row" style={{ gap: 8, marginBottom: 12 }}>
            <button
              type="button"
              className={autoAnswer ? "btn btn-primary" : "btn"}
              onClick={() => setAutoAnswer((v) => !v)}
              aria-pressed={autoAnswer}
              style={{ minHeight: 38, fontSize: 13 }}
            >
              {autoAnswer ? "✓ " : ""}Auto answer {autoAnswer ? "on" : "off"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || lines.length === 0}
              onClick={() => {
                const last = lines[lines.length - 1];
                if (last) void ask(last.text);
              }}
              style={{ minHeight: 38, fontSize: 13 }}
            >
              Answer last
            </button>
            {busy && status === "active" ? (
              <span className="small muted">drafting…</span>
            ) : null}
          </div>
          )}
          {isMock ? (
            <p className="small">
              {mockDone || status === "ended"
                ? "Practice finished — the notes are above and every question stays in the transcript."
                : mockBusy
                  ? "The interviewer is reading your answer…"
                  : mockListening
                    ? "Listening — say your answer, then press Send. Press ■ to stop."
                    : mockVoice
                      ? mockSpeaking
                        ? "The interviewer is asking the question out loud."
                        : "Press the mic and speak your answer, then press Send. You can type it instead at any time."
                      : "Type your answer below and press Send. The interviewer reads it and asks the next question."}
            </p>
          ) : answer ? (
            <>
              <div className="row" style={{ marginBottom: 10, gap: 8 }}>
                <span className="pill pill-live">suggested answer</span>
                <span className="small muted">{provider}</span>
                <div className="spacer" />
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={copyAnswer}
                  aria-live="polite"
                  style={{ minHeight: 34, fontSize: 12.5, padding: "0 10px" }}
                >
                  {copied ? "Copied ✓" : "Copy answer"}
                </button>
              </div>
              <div className="answer">{answer}</div>
              {timing ? (
                <p className="small muted" style={{ marginTop: -4 }}>
                  first words{" "}
                  <strong style={{ color: "var(--text)" }}>
                    {timing.ttftMs != null
                      ? `${(timing.ttftMs / 1000).toFixed(2)}s`
                      : "n/a"}
                  </strong>{" "}
                  · complete{" "}
                  <strong style={{ color: "var(--text)" }}>
                    {(timing.totalMs / 1000).toFixed(2)}s
                  </strong>
                  {timingStats.ttftCount > 0 ? (
                    <>
                      {" "}
                      · avg first words{" "}
                      {(timingStats.sumTtft / timingStats.ttftCount / 1000)                      .toFixed(
                        2,
                      )}
                      s over {timingStats.ttftCount}{" "}
                      {timingStats.ttftCount === 1 ? "answer" : "answers"}
                    </>
                  ) : null}
                </p>
              ) : null}
            </>
          ) : (
            <p className="small">
              Answers appear here. With auto answer on, a draft is generated the
              moment a question is detected — otherwise press Answer below.
            </p>
          )}

          {isMock && (mockDone || status === "ended") ? (
            <p className="small muted" style={{ margin: 0 }}>
              Practice finished — press “Practice again” above for another run.
            </p>
          ) : (
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              if (isMock) {
                stopMockListen();
                void mockTurn(question);
              } else void ask(question);
            }}
          >
            {isMock && mockVoice ? (
              <button
                type="button"
                className={mockListening ? "btn btn-danger" : "btn"}
                onClick={mockListening ? stopMockListen : startMockListen}
                disabled={mockBusy || mockDone}
                aria-pressed={mockListening}
                aria-label={mockListening ? "Stop listening" : "Answer by voice"}
                title={mockListening ? "Stop listening" : "Answer by voice"}
                style={{ minWidth: 46 }}
              >
                {mockListening ? "■" : "🎤"}
              </button>
            ) : null}
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                isMock
                  ? mockVoice
                    ? "Speak with the mic, or type here…"
                    : "Type your answer…"
                  : "Ask or correct a question…"
              }
              aria-label={isMock ? "Your answer" : "Question to answer"}
              enterKeyHint="send"
              disabled={isMock && mockDone}
            />
            <button
              className="btn btn-primary"
              disabled={
                !question.trim() || busy || mockBusy || (isMock && mockDone)
              }
              style={{ minWidth: 88 }}
            >
              {isMock ? "Send" : "Answer"}
            </button>
          </form>
          )}
        </section>
        )}
      </div>

      {showDebug ? (
        <div className="debug-panel">
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Debug</div>
          <div>mic level: {meterWidth(micLevel)}%</div>
          <div>tab level: {meterWidth(tabLevel)}%</div>
          <div>ASR: {asrState}</div>
          <div>setup: {setupError || "ok"}</div>
          <div>captureReady: {String(captureReady)}</div>
          <div>hasMic: {String(hasMic)} hasTab: {String(hasTab)}</div>
          <div>
            last partial:{" "}
            {lastPartialAt ? new Date(lastPartialAt).toLocaleTimeString() : "—"}
          </div>
          <div>
            last final:{" "}
            {lastFinalAt ? new Date(lastFinalAt).toLocaleTimeString() : "—"}
          </div>
          <div>
            answer TTFT:{" "}
            {lastTtft != null ? `${(lastTtft / 1000).toFixed(2)}s` : "—"}
          </div>
          <div>auto answer: {autoAnswer ? "on" : "off"}</div>
        </div>
      ) : null}

      {blocked ? (
        <div className="overlay">
          <div className="card">
            <span className="pill pill-warn">{blockedCopy.pill}</span>
            <h2 style={{ marginTop: 14 }}>{blockedCopy.title}</h2>
            <p className="small">{blockedCopy.body}</p>
            <div className="row">
              <Link href="/pricing" className="btn btn-primary">
                See plans
              </Link>
              <button className="btn" onClick={() => setBlocked(null)}>
                Dismiss
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The notes the model writes are a handful of headings and bullets, so this
 * renders them directly rather than pulling in a markdown parser.
 */
function NotesMarkdown({ text }: { text: string }) {
  return (
    <div className="notes-body">
      {text.split("\n").map((raw, i) => {
        const line = raw.trim();
        if (!line) return null;
        if (line.startsWith("#")) {
          return (
            <div key={i} className="notes-head">
              {line.replace(/^#+\s*/, "")}
            </div>
          );
        }
        if (/^[-*•]\s+/.test(line)) {
          return (
            <div key={i} className="notes-item">
              {line.replace(/^[-*•]\s+/, "")}
            </div>
          );
        }
        return (
          <p key={i} className="small" style={{ margin: "4px 0" }}>
            {line}
          </p>
        );
      })}
    </div>
  );
}
