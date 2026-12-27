import { NextResponse } from "next/server";
import { answerProvider } from "@/lib/llm";

export async function GET() {
  return NextResponse.json({
    asr: process.env.DEEPGRAM_API_KEY ? "deepgram" : "browser",
    llm: answerProvider(),
    billing: Boolean(
      process.env.PAYSTACK_SECRET_KEY || process.env.POLAR_ACCESS_TOKEN,
    ),
  });
}
