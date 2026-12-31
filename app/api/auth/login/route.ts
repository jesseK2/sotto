import { NextResponse } from "next/server";
import { createAuthSession, getUserByEmail } from "@/lib/db";
import { cookieOptions, SESSION_COOKIE, verifyPassword } from "@/lib/auth";
import { requestDetails, sendLoginAlertEmail } from "@/lib/email";

export async function POST(req: Request) {
  const { email, password } = (await req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };
  if (!email || !password) {
    return NextResponse.json({ error: "Email and password required." }, { status: 400 });
  }

  const user = await getUserByEmail(email);
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return NextResponse.json({ error: "Wrong email or password." }, { status: 401 });
  }

  const token = await createAuthSession(user.id);
  // Best-effort security alert: failures are logged, never shown to the user.
  await sendLoginAlertEmail(user.email, requestDetails(req));
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, cookieOptions());
  return res;
}
