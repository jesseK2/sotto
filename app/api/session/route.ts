import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  answerTimingStats,
  budgetFor,
  createCallSession,
  deleteCallSession,
  getCallSession,
  listCallSessions,
  listSessionAnswers,
  readTranscript,
  sessionAnswerQuota,
} from "@/lib/db";
import { userFromRequest } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({
      sessions: (await listCallSessions(user.id)).map((s) => ({
        id: s.id,
        title: s.title,
        status: s.status,
        minutes: Math.round(s.seconds_used / 60),
        createdAt: s.created_at,
      })),
      budget: await budgetFor(user.id),
    });
  }

  const session = await getCallSession(id);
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
      notes: session.notes || "",
    },
    transcript: await readTranscript(session.id),
    budget: await budgetFor(user.id),
    answers: {
      ...(await sessionAnswerQuota(session.id, user.id)),
      list: await listSessionAnswers(session.id),
    },
    timing: await answerTimingStats(session.id),
  });
}

/** Deletes one of the signed-in user's sessions and all of its content. */
export async function DELETE(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing id." }, { status: 400 });

  const session = await getCallSession(id);
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }
  await deleteCallSession(user.id, id);
  return NextResponse.json({ ok: true });
}

export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const budget = await budgetFor(user.id);
  if (budget.remainingSeconds <= 0) {
    return NextResponse.json(
      { error: "out-of-minutes", budget },
      { status: 402 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, string>;

  // Mock practice interviews start on Professional.
  if (body.mode === "mock" && !budget.canMock) {
    return NextResponse.json(
      {
        error: "mock-locked",
        message:
          "Mock practice interviews come with Professional and Premium. Your current plan can still run live calls.",
        budget,
      },
      { status: 403 },
    );
  }

  const session = await createCallSession(user.id, {
    title: body.title?.trim() || "Untitled call",
    context: body.context || "",
    instructions: body.instructions || "",
    mode: body.mode || "interview",
    model: body.model || "",
    language: body.language || "",
  });

  return NextResponse.json({ session: { id: session.id }, budget });
}
