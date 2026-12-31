import { NextResponse } from "next/server";
import { getUserByEmail, setUserPassword } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { requestDetails, sendPasswordChangedEmail } from "@/lib/email";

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

  const user = await getUserByEmail(email);
  if (user) {
    await setUserPassword(user.id, await hashPassword(password));
    // Best-effort security alert to the account owner.
    await sendPasswordChangedEmail(user.email, requestDetails(req));
  }

  // Don't reveal whether the email exists.
  return NextResponse.json({ ok: true });
}
