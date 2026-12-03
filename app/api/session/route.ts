import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  answerTimingStats,
  budgetFor,
  createCallSession,
  getCallSession,
  listCallSessions,
  readTranscript,
  sessionAnswerQuota,
} from "@/lib/db";
import { userFromRequest } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const user = userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({
      sessions: listCallSessions(user.id).map((s) => ({
        id: s.id,
        title: s.title,
        status: s.status,
        minutes: Math.round(s.seconds_used / 60),
        createdAt: s.created_at,
      })),
      budget: budgetFor(user.id),
    });
  }

  const session = getCallSession(id);
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }

  return NextResponse.json({
    session: {
      id: session.id,
      title: session.title,
      mode: session.mode,
      status: session.status,
      secondsUsed: session.seconds_used,
      context: session.context,
      instructions: session.instructions,
      model: session.model,
      language: session.language,
    },
    transcript: readTranscript(session.id),
    budget: budgetFor(user.id),
    answers: sessionAnswerQuota(session.id, user.id),
    timing: answerTimingStats(session.id),
  });
}

export async function POST(req: NextRequest) {
  const user = userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const budget = budgetFor(user.id);
  if (budget.remainingSeconds <= 0) {
    return NextResponse.json(
      { error: "out-of-minutes", budget },
      { status: 402 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  const session = createCallSession(user.id, {
    title: body.title?.trim() || "Untitled call",
    context: body.context || "",
    instructions: body.instructions || "",
    mode: body.mode || "interview",
    model: body.model || "",
    language: body.language || "",
  });

  return NextResponse.json({ session: { id: session.id }, budget });
}
