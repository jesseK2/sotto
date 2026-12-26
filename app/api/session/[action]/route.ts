import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  appendTranscript,
  budgetFor,
  consumeAnswer,
  recordAnswerTiming,
  saveSessionAnswer,
  endCallSession,
  getCallSession,
  readTranscript,
  startCallSession,
  tickCallSession,
  updateSessionSettings,
} from "@/lib/db";
import { userFromRequest } from "@/lib/auth";
import {
  answerProvider,
  generateAnswer,
  modelFor,
  streamAnswer,
} from "@/lib/llm";

const ACTIONS = [
  "start",
  "tick",
  "end",
  "answer",
  "transcript",
  "settings",
] as const;
type Action = (typeof ACTIONS)[number];

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ action: string }> },
) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { action } = await ctx.params;
  if (!ACTIONS.includes(action as Action)) {
    return NextResponse.json({ error: "Unknown action." }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  const id = body.id;
  const session = id ? await getCallSession(id) : undefined;
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }

  /* --------------------------------------------------------- start */
  if (action === "start") {
    const budget = await budgetFor(user.id);
    if (budget.remainingSeconds <= 0) {
      return NextResponse.json({ error: "out-of-minutes", budget }, { status: 402 });
    }
    const started = await startCallSession(id);
    return NextResponse.json({
      session: { id: started.id, status: started.status },
      budget: await budgetFor(user.id),
    });
  }

  /* ---------------------------------------------------------- tick */
  if (action === "tick") {
    const result = await tickCallSession(id);
    const budget = result?.budget ?? (await budgetFor(user.id));
    return NextResponse.json({
      status: result?.session.status ?? "ended",
      secondsUsed: result?.session.seconds_used ?? 0,
      budget,
      limitReached: result?.limitReached ?? null,
      sessionLimitSeconds: budget.sessionLimitSeconds,
    });
  }

  /* ----------------------------------------------------------- end */
  if (action === "end") {
    await endCallSession(id);
    return NextResponse.json({
      status: "ended",
      budget: await budgetFor(user.id),
      transcript: await readTranscript(id),
    });
  }

  /* ---------------------------------------------------- transcript */
  if (action === "transcript") {
    const speaker =
      body.speaker === "you" || body.speaker === "them"
        ? body.speaker
        : undefined;
    await appendTranscript(id, body.text || "", speaker);
    return NextResponse.json({ ok: true });
  }

  /* ------------------------------------------------------ settings */
  if (action === "settings") {
    await updateSessionSettings(id, {
      model: typeof body.model === "string" ? body.model : undefined,
      language: typeof body.language === "string" ? body.language : undefined,
    });
    return NextResponse.json({ ok: true });
  }

  /* -------------------------------------------------------- answer */
  if (action === "answer") {
    const isAuto = body.source === "auto";
    // Budget and transcript do not depend on each other: read them together
    // so the model starts a round trip sooner.
    const [budget, transcript] = await Promise.all([
      budgetFor(user.id),
      readTranscript(id),
    ]);
    if (budget.remainingSeconds <= 0) {
      return NextResponse.json(
        { error: "out-of-minutes", budget },
        { status: 402 },
      );
    }
    const quota = await consumeAnswer(id, user.id);
    if (!quota.allowed) {
      return NextResponse.json(
        {
          error: "answer-limit",
          answers: quota,
          budget,
        },
        { status: 402 },
      );
    }
    // Short context: every extra line is input tokens on the critical path.
    const recent = transcript
      .slice(isAuto ? -2 : -6)
      .map((l) => l.text)
      .join("\n");
    const input = {
      question: body.question || "",
      transcript: recent,
      context: isAuto ? session.context.slice(0, 1000) : session.context,
      instructions: session.instructions,
      mode: session.mode,
      model: body.model || session.model || undefined,
      language: body.language || session.language || undefined,
      maxTokens: isAuto ? 160 : 700,
      fast: isAuto,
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
          let fullAnswer = "";
          try {
            controller.enqueue(
              frame({ type: "meta", provider, model, answers: quota }),
            );
            for await (const chunk of streamAnswer(input)) {
              if (ttftMs === null) ttftMs = Date.now() - startedAt;
              fullAnswer += chunk;
              controller.enqueue(frame({ type: "delta", text: chunk }));
            }
            const totalMs = Date.now() - startedAt;
            await recordAnswerTiming({
              sessionId: id,
              userId: user.id,
              ttftMs,
              totalMs,
              provider,
              model,
              source: body.source === "auto" ? "auto" : "manual",
              questionChars: (body.question || "").length,
            });
            if (fullAnswer.trim()) {
              await saveSessionAnswer({
                sessionId: id,
                userId: user.id,
                question: body.question || "",
                answer: fullAnswer,
                source: body.source === "auto" ? "auto" : "manual",
                provider,
                model,
              });
            }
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
    await recordAnswerTiming({
      sessionId: id,
      userId: user.id,
      ttftMs: null, // not observable without streaming
      totalMs,
      provider: result.provider,
      model: result.model,
      source: body.source === "auto" ? "auto" : "manual",
      questionChars: (body.question || "").length,
    });
    if (result.answer?.trim()) {
      await saveSessionAnswer({
        sessionId: id,
        userId: user.id,
        question: body.question || "",
        answer: result.answer,
        source: body.source === "auto" ? "auto" : "manual",
        provider: result.provider,
        model: result.model,
      });
    }
    return NextResponse.json({
      ...result,
      answers: quota,
      timing: { ttftMs: null, totalMs },
    });
  }

  return NextResponse.json({ error: "Unhandled." }, { status: 500 });
}
