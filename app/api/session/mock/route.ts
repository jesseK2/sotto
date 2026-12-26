import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  appendTranscript,
  getCallSession,
  readTranscript,
  type TranscriptLine,
} from "@/lib/db";
import { userFromRequest } from "@/lib/auth";
import { interviewerTurn } from "@/lib/llm";
import { MOCK_TURNS } from "@/lib/mock";

function asDialogue(lines: TranscriptLine[]): string {
  return lines
    .map((l) => `${l.speaker === "you" ? "Candidate" : "Interviewer"}: ${l.text}`)
    .join("\n");
}

/**
 * One turn of a mock interview.
 *
 * The browser sends the candidate's answer (or nothing, for the opening
 * question) and gets the interviewer's next line back. Both sides are written
 * to the normal transcript, so practice calls appear and export like any
 * other call.
 */
export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    answer?: string;
  };
  const session = body.id ? await getCallSession(body.id) : undefined;
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }
  if (session.mode !== "mock") {
    return NextResponse.json(
      { error: "This session is not a mock interview." },
      { status: 400 },
    );
  }
  if (session.status === "ended") {
    return NextResponse.json(
      { error: "This practice interview has ended." },
      { status: 409 },
    );
  }

  const answer = (body.answer || "").trim().slice(0, 4000);
  if (answer) await appendTranscript(session.id, answer, "you");

  const lines = await readTranscript(session.id);
  const asked = lines.filter((l) => l.speaker === "them").length;

  if (asked >= MOCK_TURNS) {
    return NextResponse.json({
      done: true,
      turn: asked,
      maxTurns: MOCK_TURNS,
      transcript: lines,
    });
  }

  try {
    const { text } = await interviewerTurn({
      context: session.context,
      transcript: asDialogue(lines),
      language: session.language || undefined,
      turn: asked,
      maxTurns: MOCK_TURNS,
    });
    if (text) await appendTranscript(session.id, text, "them");
    return NextResponse.json({
      done: false,
      turn: asked + 1,
      maxTurns: MOCK_TURNS,
      question: text,
      transcript: await readTranscript(session.id),
    });
  } catch (err) {
    console.error("[mock]", err);
    return NextResponse.json(
      { error: "The interviewer model did not respond. Try again in a moment." },
      { status: 502 },
    );
  }
}
