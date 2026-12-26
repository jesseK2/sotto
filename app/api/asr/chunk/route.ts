import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { budgetFor, getCallSession } from "@/lib/db";
import { userFromRequest } from "@/lib/auth";
import { asrLanguageFor, asrModelFor } from "@/lib/asr";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Rolling transcription fallback.
 *
 * The preferred path is a browser WebSocket straight to Deepgram, opened with a
 * short-lived token. That needs a Member-role key, and iOS Safari has no
 * browser speech engine either — so on a phone without that key there would be
 * no transcript at all.
 *
 * This route takes short mono 16-bit/16 kHz buffers and asks Deepgram's
 * prerecorded endpoint to transcribe them. It is one round trip per spoken
 * phrase rather than a live stream, but it works in every browser and needs
 * only an ordinary transcription key.
 */
export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) return NextResponse.json({ error: "no-asr-key" }, { status: 503 });

  const id = req.nextUrl.searchParams.get("id") || "";
  const session = id ? await getCallSession(id) : undefined;
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }
  if (session.status !== "active") {
    return NextResponse.json({ error: "Session not active." }, { status: 409 });
  }

  const budget = await budgetFor(user.id);
  if (budget.remainingSeconds <= 0) {
    return NextResponse.json({ error: "out-of-minutes" }, { status: 402 });
  }

  const audio = await req.arrayBuffer();
  // 16 kHz * 2 bytes ≈ 32 kB/s. Under ~0.3 s there is nothing to hear.
  if (audio.byteLength < 9_600) {
    return NextResponse.json({ text: "" });
  }
  if (audio.byteLength > 4 * 1024 * 1024) {
    return NextResponse.json({ error: "chunk-too-large" }, { status: 413 });
  }

  const params = new URLSearchParams({
    model: asrModelFor(session.language, process.env.DEEPGRAM_MODEL || "nova-3"),
    language: asrLanguageFor(session.language, process.env.DEEPGRAM_LANGUAGE || "en"),
    smart_format: "true",
    punctuate: "true",
    encoding: "linear16",
    sample_rate: "16000",
    channels: "1",
  });

  try {
    const res = await fetch(`https://api.deepgram.com/v1/listen?${params}`, {
      method: "POST",
      headers: {
        Authorization: `Token ${key}`,
        "Content-Type": "application/octet-stream",
      },
      body: audio,
      cache: "no-store",
    });

    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200);
      console.error("[asr chunk]", res.status, detail);
      return NextResponse.json(
        { error: res.status === 401 || res.status === 403 ? "asr-forbidden" : "asr-failed" },
        { status: res.status === 401 || res.status === 403 ? 503 : 502 },
      );
    }

    const json = (await res.json()) as any;
    const text: string =
      json?.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || "";
    return NextResponse.json(
      { text },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    console.error("[asr chunk]", err);
    return NextResponse.json({ error: "asr-failed" }, { status: 502 });
  }
}
