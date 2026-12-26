import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  getCallSession,
  readTranscript,
  saveSessionNotes,
  type TranscriptLine,
} from "@/lib/db";
import { userFromRequest } from "@/lib/auth";
import { callNotes } from "@/lib/llm";

function asDialogue(lines: TranscriptLine[]): string {
  return lines
    .map((l) => {
      const who =
        l.speaker === "you" ? "Candidate" : l.speaker === "them" ? "Interviewer" : "Speaker";
      return `${who}: ${l.text}`;
    })
    .join("\n");
}

/**
 * Post-call notes, written once and kept with the session. `force` rewrites
 * them after the transcript changed (a follow-up question, say).
 */
export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    force?: boolean;
  };
  const session = body.id ? await getCallSession(body.id) : undefined;
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }
  if (!body.force && session.notes) {
    return NextResponse.json({ notes: session.notes, cached: true });
  }

  const lines = await readTranscript(session.id);
  if (lines.length === 0) {
    return NextResponse.json(
      { error: "There is nothing on this call to summarise yet." },
      { status: 400 },
    );
  }

  try {
    const result = await callNotes({
      title: session.title,
      context: session.context,
      transcript: asDialogue(lines),
      mode: session.mode,
    });
    await saveSessionNotes(session.id, result.text);
    return NextResponse.json({
      notes: result.text,
      cached: false,
      provider: result.provider,
      model: result.model,
    });
  } catch (err) {
    console.error("[notes]", err);
    return NextResponse.json(
      { error: "The model did not answer. Try again in a moment." },
      { status: 502 },
    );
  }
}
