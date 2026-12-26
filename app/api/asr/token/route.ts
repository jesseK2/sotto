import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { budgetFor, getCallSession } from "@/lib/db";
import { userFromRequest } from "@/lib/auth";
import { asrLanguageFor, asrModelFor } from "@/lib/asr";

/**
 * Hands the browser a short-lived Deepgram token and the socket URL.
 *
 * The token is good for one handshake, so the API key never leaves the server
 * and no WebSocket proxy is needed — which is what lets this run on Workers.
 */
export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  // Minting browser tokens needs a Member-or-higher key. A separate variable
  // keeps a restricted transcription key from being the only credential.
  const key =
    process.env.DEEPGRAM_TOKEN_API_KEY || process.env.DEEPGRAM_API_KEY;
  if (!key) {
    return NextResponse.json({ error: "no-asr-key" }, { status: 503 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  const session = body.id ? await getCallSession(body.id) : undefined;
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }
  if (session.status !== "active") {
    return NextResponse.json({ error: "Session not active." }, { status: 409 });
  }

  const budget = await budgetFor(user.id);
  if (budget.remainingSeconds <= 0) {
    return NextResponse.json(
      { error: "out-of-minutes", budget },
      { status: 402 },
    );
  }

  let token = "";
  try {
    const res = await fetch(
      "https://api.deepgram.com/v1/auth/grant?ttl_seconds=60",
      {
        method: "POST",
        headers: {
          Authorization: `Token ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl_seconds: 60 }),
        cache: "no-store",
      },
    );
    if (res.status === 401 || res.status === 403) {
      console.error(
        "[asr token] this Deepgram key cannot mint browser tokens — set a Member-role key in DEEPGRAM_TOKEN_API_KEY",
      );
      return NextResponse.json(
        { error: "asr-token-forbidden" },
        { status: 503 },
      );
    }
    if (!res.ok) {
      console.error("[asr token] grant failed", res.status);
      return NextResponse.json({ error: "asr-unavailable" }, { status: 502 });
    }
    const json = (await res.json()) as { access_token?: string };
    token = json.access_token || "";
  } catch (err) {
    console.error("[asr token]", err);
    return NextResponse.json({ error: "asr-unavailable" }, { status: 502 });
  }

  if (!token) {
    return NextResponse.json({ error: "asr-unavailable" }, { status: 502 });
  }

  // The call's own language decides what the transcriber listens for; the env
  // var is only the default for sessions that never picked one.
  const params = new URLSearchParams({
    encoding: "linear16",
    sample_rate: "16000",
    channels: "1",
    model: asrModelFor(session.language, process.env.DEEPGRAM_MODEL || "nova-3"),
    language: asrLanguageFor(session.language, process.env.DEEPGRAM_LANGUAGE || "en"),
    interim_results: "true",
    smart_format: "true",
    punctuate: "true",
    numerals: "true",
    // A short pause still ends a phrase for a quick answer, but 300 ms keeps
    // words together better than 100 ms, which cut questions in half.
    endpointing: "300",
    // Marks the true end of a sentence after a longer silence.
    utterance_end_ms: "1000",
    vad_events: "true",
  });

  return NextResponse.json(
    {
      token,
      url: `wss://api.deepgram.com/v1/listen?${params.toString()}`,
      expiresIn: 60,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
