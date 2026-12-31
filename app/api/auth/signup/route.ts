import { NextResponse } from "next/server";
import { createUser, getUserByEmail, createAuthSession } from "@/lib/db";
import { hashPassword, cookieOptions, SESSION_COOKIE } from "@/lib/auth";
import { sendWelcomeEmail } from "@/lib/email";

export async function POST(req: Request) {
  const { email, password } = (await req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };

  if (!email || !/.+@.+\..+/.test(email)) {
    return NextResponse.json({ error: "Enter a valid email." }, { status: 400 });
  }
  if (!password || password.length < 8) {
    return NextResponse.json(
      { error: "Password must be at least 8 characters." },
      { status: 400 },
    );
  }
  if (await getUserByEmail(email)) {
    return NextResponse.json(
      { error: "That email already has an account." },
      { status: 409 },
    );
  }

  const user = await createUser(email, await hashPassword(password));
  const token = await createAuthSession(user.id);
  // Best-effort: sendEmail catches its own errors and never fails signup.
  await sendWelcomeEmail(user.email);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, cookieOptions());
  return res;
}
