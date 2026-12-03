"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import ThemeToggle from "./ThemeToggle";
import { PLANS } from "@/lib/plans";

type Line = { at: number; text: string };
type Status = "created" | "active" | "ended";
type Meter = { kind: "tab" | "mic"; analyser: AnalyserNode };

/** RMS above this counts as "audio is arriving". */
const HEARD_LEVEL = 0.015;

/** Floor between automatic answers: stops one question firing twice. */
const MIN_GAP_MS = 3000;

function looksLikeQuestion(text: string): boolean {
  return (
    /\?\s*$/.test(text) ||
    /^(what|how|why|when|where|who|which|tell me|walk me|describe|explain|can you|could you|would you|have you|do you|did you|talk me through)\b/i.test(
      text,
    )
  );
}

function meterWidth(rms: number): number {
  // Speech sits around 0.02–0.2 RMS, so stretch it across the bar.
  return Math.min(100, Math.round(rms * 400));
}

export default function LiveSession({ sessionId }: { sessionId: string }) {
  const [title, setTitle] = useState("Call session");
  const [status, setStatus] = useState<Status>("created");
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState("");
  const [answer, setAnswer] = useState("");
  const [provider, setProvider] = useState("");
  const [remaining, setRemaining] = useState(0);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState("");
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<
    null | "minutes" | "answers" | "interview"
  >(null);
  const [answersUsed, setAnswersUsed] = useState(0);
  const [answersLimit, setAnswersLimit] = useState<number | null>(null);
  const [sessionLimitSeconds, setSessionLimitSeconds] = useState(0);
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

  const wsRef = useRef<WebSocket | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const levelRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const metersRef = useRef<Meter[]>([]);
  const sinkRef = useRef<((buf: ArrayBuffer) => void) | null>(null);
  const stopCaptureRef = useRef<(() => void) | null>(null);
  const recognitionRef = useRef<any>(null);
  const runningRef = useRef(false);
  const autoRef = useRef(true);
  const asrPrefRef = useRef<string>("");
  const pendingRef = useRef<string | null>(null);
  const lastAutoRef = useRef(0);
  const limitHitRef = useRef(false);
  const lastSpecRef = useRef<string | null>(null);

  useEffect(() => {
    autoRef.current = autoAnswer;
  }, [autoAnswer]);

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
      setStatus(sJson.session.status);
      setLines(sJson.transcript || []);
      setRemaining(sJson.budget?.remainingSeconds ?? 0);
      setAnswersUsed(sJson.answers?.used ?? 0);
      setAnswersLimit(sJson.answers?.limit ?? null);
      setSessionLimitSeconds(sJson.budget?.sessionLimitSeconds ?? 0);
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

  /** Answer on an unfinished transcript line, so we don't wait for endpointing. */
  function maybeSpeculate(raw: string) {
    if (!autoRef.current || limitHitRef.current) return;
    const clean = raw.trim();
    if (!/\?\s*$/.test(clean)) return;
    if (clean.split(/\s+/).length < 4) return;
    if (Date.now() - lastAutoRef.current < MIN_GAP_MS) return;
    lastSpecRef.current = clean;
    void ask(clean, "auto");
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
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setLines((l) => [...l, { at: Date.now(), text: clean }]);
      setInterim("");
      post("transcript", { text: clean });

      if (!autoRef.current) return;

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

      if (!looksLikeQuestion(clean)) return;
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
    addTimingSample(ttftMs, totalMs);
    setQuestion("");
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

  async function setupAudio(): Promise<boolean> {
    setSettingUp(true);
    setAudioError("");
    setNotice("");
    stopCapture();
    setTabHeard(false);
    setMicHeard(false);

    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ctx: AudioContext = new Ctx();
    await ctx.resume();

    const problems: string[] = [];
    const streams: MediaStream[] = [];
    const sources: AudioNode[] = [];
    const meters: Meter[] = [];

    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      const audioTracks = display.getAudioTracks();
      if (audioTracks.length) {
        streams.push(display);
        const node = ctx.createMediaStreamSource(new MediaStream(audioTracks));
        sources.push(node);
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
    } catch {
      problems.push("the tab/screen share was cancelled");
    }

    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      streams.push(mic);
      const node = ctx.createMediaStreamSource(mic);
      sources.push(node);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      node.connect(analyser);
      meters.push({ kind: "mic", analyser });
    } catch {
      problems.push("the microphone was blocked");
    }

    if (!sources.length) {
      await ctx.close();
      setSettingUp(false);
      setCaptureReady(false);
      setHasTab(false);
      setHasMic(false);
      setAudioError(problems.join("; ") || "No audio source available.");
      return false;
    }

    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    sources.forEach((s) => s.connect(processor));
    processor.connect(sink);
    sink.connect(ctx.destination);

    processor.onaudioprocess = (ev) => {
      if (!sinkRef.current) return; // still in the check step: don't send audio
      sinkRef.current(toPcm16(ev.inputBuffer.getChannelData(0), ctx.sampleRate));
    };

    const tab = meters.some((m) => m.kind === "tab");
    const mic = meters.some((m) => m.kind === "mic");

    metersRef.current = meters;
    stopCaptureRef.current = () => {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {}
      streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      void ctx.close();
    };

    setHasTab(tab);
    setHasMic(mic);
    setCaptureReady(tab || mic);
    setSettingUp(false);
    setAudioError(problems.join("; "));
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

  function startDeepgram() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(
      `${proto}://${location.host}/api/stream?id=${sessionId}`,
    );
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = () => {
      sinkRef.current = (buf) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(buf);
      };
      runningRef.current = true;
      setRunning(true);
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "partial") {
          setInterim(msg.text);
          maybeSpeculate(msg.text);
        } else if (msg.type === "final") commitLine(msg.text);
      } catch {}
    };

    ws.onclose = (ev) => {
      if (ev.code === 4001) {
        setNotice(
          "No DEEPGRAM_API_KEY on the server — falling back to the browser speech engine (microphone only).",
        );
        startBrowserAsr();
      } else if (ev.code === 4002) {
        setBlocked("minutes");
        void stopAll();
      } else if (ev.code === 4004) {
        void stopAll();
      } else if (ev.code === 4006) {
        setBlocked("interview");
        void stopAll();
      }
    };
  }

  function startBrowserAsr() {
    const SR =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SR) {
      setNotice(
        "This browser has no speech engine. Use Chrome, or add a DEEPGRAM_API_KEY to .env.",
      );
      return;
    }
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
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
      if (runningRef.current) {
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
    sinkRef.current = null;
    try {
      wsRef.current?.close();
    } catch {}
    wsRef.current = null;
    stopCapture();
    setInterim("");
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
    if (asrPrefRef.current === "deepgram") startDeepgram();
    else startBrowserAsr();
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
    };
  }, [sessionId]);

  const mm = Math.floor(remaining / 60);
  const ss = String(remaining % 60).padStart(2, "0");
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
          body: `You have used every minute on this plan. Upgrade for ${PLANS.pro.minutes.toLocaleString()} or ${PLANS.max.minutes.toLocaleString()} minutes a month — your transcript is saved either way.`,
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

  return (
    <div className="live-shell">
      <header className="live-head">
        <Link href="/dashboard" className="btn" style={{ padding: "7px 12px" }}>
          ←
        </Link>
        <div>
          <strong style={{ fontSize: 15 }}>{title}</strong>
          <div className="small muted">
            {asrMode === "deepgram" ? "Deepgram streaming" : "Browser speech engine"}
          </div>
        </div>
        <div className="spacer" />
        <span className={live ? "pill pill-live" : "pill"}>
          {live ? "listening" : status}
        </span>
        <div className={`timer ${!unlimited && remaining < 120 ? "low" : ""}`}>
          {unlimited ? "∞" : `${mm}:${ss}`}
        </div>
        {answersLimit !== null ? (
          <span className="pill">
            answers {answersUsed}/{answersLimit}
          </span>
        ) : null}
        <label className="row small muted" style={{ gap: 6 }}>
          <input
            type="checkbox"
            checked={autoAnswer}
            onChange={(e) => setAutoAnswer(e.target.checked)}
            style={{ width: "auto" }}
          />
          auto answer
        </label>
        <ThemeToggle />
        {live ? (
          <button className="btn btn-danger" onClick={stop}>
            End call
          </button>
        ) : null}
      </header>

      <div className="live-body">
        <section className="pane">
          {notice ? (
            <div className="notice" style={{ marginBottom: 14 }}>
              {notice}
            </div>
          ) : null}

          {showSetup ? (
            <>
              <h2 style={{ fontSize: 20 }}>Check we can hear the call</h2>
              <p className="small" style={{ marginBottom: 0 }}>
                Sotto never joins the meeting. It listens to the audio your
                computer is already playing, plus your own microphone.
              </p>

              <ol className="steps">
                <li>
                  <span className="n">1</span>
                  <span>
                    Press <b>Set up audio</b> below.
                  </span>
                </li>
                <li>
                  <span className="n">2</span>
                  <span>
                    In the picker choose the <b>meeting tab</b> (Zoom, Meet, Teams
                    — whichever is running the call) and tick{" "}
                    <b>“Also share tab audio”</b> at the bottom left.
                  </span>
                </li>
                <li>
                  <span className="n">3</span>
                  <span>
                    Have the other person talk, or play any sound in that tab, and
                    watch the <b>Call audio</b> meter move.
                  </span>
                </li>
              </ol>

              <div className="row" style={{ marginTop: 16 }}>
                <button
                  className="btn"
                  onClick={setupAudio}
                  disabled={settingUp}
                >
                  {settingUp
                    ? "Waiting for the picker…"
                    : captureReady
                      ? "Set up audio again"
                      : "Set up audio"}
                </button>
                <button
                  className="btn btn-primary"
                  onClick={start}
                  disabled={busy || settingUp}
                >
                  {busy ? "Starting…" : "Start listening"}
                </button>
              </div>

              {audioError ? (
                <p className="error" style={{ marginTop: 12 }}>
                  {audioError}
                </p>
              ) : null}

              {captureReady ? (
                <div className="card" style={{ marginTop: 16, padding: 16 }}>
                  <div className="row" style={{ marginBottom: 8 }}>
                    {callHeard ? (
                      <span className="pill pill-live">
                        ✓ We can hear the call
                      </span>
                    ) : silent ? (
                      <span className="pill pill-warn">
                        Silent so far — no audio detected
                      </span>
                    ) : (
                      <span className="pill">Listening for audio…</span>
                    )}
                    <span className="small muted">
                      {[
                        hasTab ? "call tab" : null,
                        hasMic ? "microphone" : null,
                      ]
                        .filter(Boolean)
                        .join(" + ")}
                    </span>
                  </div>

                  <div className="meter-row">
                    <span>Call audio (tab)</span>
                    <div className="meter">
                      <i style={{ width: `${meterWidth(tabLevel)}%` }} />
                    </div>
                    <span>{hasTab ? `${meterWidth(tabLevel)}%` : "—"}</span>
                  </div>

                  <div className="meter-row">
                    <span>Your microphone</span>
                    <div className="meter">
                      <i style={{ width: `${meterWidth(micLevel)}%` }} />
                    </div>
                    <span>{hasMic ? `${meterWidth(micLevel)}%` : "—"}</span>
                  </div>

                  {!hasTab ? (
                    <p className="small" style={{ margin: "10px 0 0" }}>
                      No tab audio yet — the assistant would only hear you. Press{" "}
                      <b>Set up audio again</b> and tick{" "}
                      <b>“Also share tab audio”</b>.
                    </p>
                  ) : null}

                  {hasTab && tabHeard && !micHeard ? (
                    <p className="small" style={{ margin: "10px 0 0" }}>
                      Call audio is coming through. Your microphone is silent —
                      fine if you are only reading answers, but unmute it if you
                      want your own questions transcribed.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}

          {status === "ended" ? (
            <div className="card" style={{ marginBottom: 16 }}>
              <span className="pill">session ended</span>
              <p className="small" style={{ margin: "10px 0 12px" }}>
                This session is finished — the transcript stays below. Start a
                new one from the dashboard to keep going.
              </p>
              <Link href="/dashboard" className="btn btn-primary">
                Back to dashboard
              </Link>
            </div>
          ) : null}

          {!showSetup && lines.length === 0 && !interim ? (
            <p className="small">
              Transcript appears here as the conversation happens.
            </p>
          ) : null}

          {lines.map((l, i) => (
            <div className="line" key={`${l.at}-${i}`}>
              <time>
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
        </section>

        <section className="pane">
          {answer ? (
            <>
              <div className="row" style={{ marginBottom: 10 }}>
                <span className="pill pill-live">suggested answer</span>
                <span className="small muted">{provider}</span>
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
                      {(timingStats.sumTtft / timingStats.ttftCount / 1000).toFixed(
                        2,
                      )}
                      s over {timingStats.ttftCount}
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

          {busy ? <p className="small">Drafting an answer…</p> : null}

          <form
            className="row"
            style={{ marginTop: 18 }}
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
          >
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Type or correct a question…"
              style={{ flex: 1, minWidth: 200 }}
            />
            <button className="btn" disabled={!question.trim() || busy}>
              Answer
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || lines.length === 0}
              onClick={() => {
                const last = lines[lines.length - 1];
                if (last) void ask(last.text);
              }}
            >
              Answer last
            </button>
          </form>
        </section>
      </div>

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
