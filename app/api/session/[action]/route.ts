import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  appendTranscript,
  budgetFor,
  consumeAnswer,
  recordAnswerTiming,
  endCallSession,
  getCallSession,
  readTranscript,
  startCallSession,
  tickCallSession,
} from "@/lib/db";
import { userFromRequest } from "@/lib/auth";
import {
  answerProvider,
  generateAnswer,
  modelFor,
  streamAnswer,
} from "@/lib/llm";

const ACTIONS = ["start", "tick", "end", "answer", "transcript"] as const;
type Action = (typeof ACTIONS)[number];

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ action: string }> },
) {
  const user = userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { action } = await ctx.params;
  if (!ACTIONS.includes(action as Action)) {
    return NextResponse.json({ error: "Unknown action." }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  const id = body.id;
  const session = id ? getCallSession(id) : undefined;
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }

  /* --------------------------------------------------------- start */
  if (action === "start") {
    const budget = budgetFor(user.id);
    if (budget.remainingSeconds <= 0) {
      return NextResponse.json({ error: "out-of-minutes", budget }, { status: 402 });
    }
    const started = startCallSession(id);
    return NextResponse.json({
      session: { id: started.id, status: started.status },
      budget: budgetFor(user.id),
    });
  }

  /* ---------------------------------------------------------- tick */
  if (action === "tick") {
    const result = tickCallSession(id);
    return NextResponse.json({
      status: result?.session.status ?? "ended",
      secondsUsed: result?.session.seconds_used ?? 0,
      budget: result?.budget ?? budgetFor(user.id),
      limitReached: result?.limitReached ?? null,
      sessionLimitSeconds:
        result?.budget?.sessionLimitSeconds ?? budgetFor(user.id).sessionLimitSeconds,
    });
  }

  /* ----------------------------------------------------------- end */
  if (action === "end") {
    endCallSession(id);
    return NextResponse.json({
      status: "ended",
      budget: budgetFor(user.id),
      transcript: readTranscript(id),
    });
  }

  /* ---------------------------------------------------- transcript */
  if (action === "transcript") {
    appendTranscript(id, body.text || "");
    return NextResponse.json({ ok: true });
  }

  /* -------------------------------------------------------- answer */
  if (action === "answer") {
    const budget = budgetFor(user.id);
    if (budget.remainingSeconds <= 0) {
      return NextResponse.json(
        { error: "out-of-minutes", budget },
        { status: 402 },
      );
    }
    const quota = consumeAnswer(id, user.id);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: "answer-limit", answers: quota, budget: budgetFor(user.id) },
        { status: 402 },
      );
    }
    // Short context: every extra line is input tokens on the critical path.
    const recent = readTranscript(id)
      .slice(-6)
      .map((l) => l.text)
      .join("\n");
    const input = {
      question: body.question || "",
      transcript: recent,
      context: session.context,
      instructions: session.instructions,
      mode: session.mode,
      model: (body.model || session.model) || undefined,
      language: (body.language || session.language) || undefined,
    };

    if (body.stream) {
      const provider = answerProvider();
      const model = (session.model || "").trim() || modelFor(provider);
      const encoder = new TextEncoder();
      const frame = (obj: unknown) => encoder.encode(JSON.stringify(obj) + "\n");
      const stream = new ReadableStream({
        async start(controller) {
          const startedAt = Date.now();
          let ttftMs: number | null = null;
          try {
            controller.enqueue(frame({ type: "meta", provider, model, answers: quota }));
            for await (const chunk of streamAnswer(input)) {
              if (ttftMs === null) ttftMs = Date.now() - startedAt;
              controller.enqueue(frame({ type: "delta", text: chunk }));
            }
            const totalMs = Date.now() - startedAt;
            recordAnswerTiming({
              sessionId: id,
              userId: user.id,
              ttftMs,
              totalMs,
              provider,
              model,
              source: body.source === "auto" ? "auto" : "manual",
              questionChars: (body.question || "").length,
            });
            controller.enqueue(frame({ type: "timing", ttftMs, totalMs }));
            controller.enqueue(frame({ type: "done" }));
          } catch (err) {
            console.error("[answer stream]", err);
            controller.enqueue(frame({ type: "error" }));
          }
          controller.close();
        },
      });
      return new Response(stream, {
        headers: {
          "content-type": "application/x-ndjson; charset=utf-8",
          "cache-control": "no-store",
          "x-accel-buffering": "no",
        },
      });
    }

    const startedAt = Date.now();
    const result = await generateAnswer(input);
    const totalMs = Date.now() - startedAt;
    recordAnswerTiming({
      sessionId: id,
      userId: user.id,
      ttftMs: null, // not observable without streaming
      totalMs,
      provider: result.provider,
      model: result.model,
      source: body.source === "auto" ? "auto" : "manual",
      questionChars: (body.question || "").length,
    });
    return NextResponse.json({
      ...result,
      answers: quota,
      timing: { ttftMs: null, totalMs },
    });
  }

  return NextResponse.json({ error: "Unhandled." }, { status: 500 });
}
