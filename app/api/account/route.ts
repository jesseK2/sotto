import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { deleteAccount } from "@/lib/db";
import { SESSION_COOKIE, userFromRequest } from "@/lib/auth";

/**
 * Deletes the signed-in account and all of its data: sessions, transcripts,
 * answers, notes, documents and the account row. The body must say
 * { confirm: "DELETE" } so an accidental request cannot wipe an account.
 */
export async function DELETE(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as { confirm?: string };
  if (body.confirm !== "DELETE") {
    return NextResponse.json(
      { error: 'Send { "confirm": "DELETE" } to delete the account.' },
      { status: 400 },
    );
  }

  await deleteAccount(user.id);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { maxAge: 0, path: "/" });
  return res;
}
