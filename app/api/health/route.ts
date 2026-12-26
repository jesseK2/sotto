import { NextResponse } from "next/server";
import { getUserByEmail } from "@/lib/db";
import { answerProvider, modelFor } from "@/lib/llm";

export const dynamic = "force-dynamic";

/**
 * Readiness probe. Touches the database the same way a sign-in does, so a
 * broken binding shows up here instead of as a blank 500 on the login form.
 * Returns no user data and no secrets.
 */
export async function GET() {
  const started = Date.now();
  try {
    await getUserByEmail("health-probe@example.invalid");
    const provider = answerProvider();
    return NextResponse.json({
      ok: true,
      db: true,
      provider,
      model: modelFor(provider),
      asr: process.env.DEEPGRAM_API_KEY ? "configured" : "missing",
      ms: Date.now() - started,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: String(err?.message || err).slice(0, 200) },
      { status: 503 },
    );
  }
}
