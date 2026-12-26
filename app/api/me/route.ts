import { NextResponse } from "next/server";
import { budgetFor, getUser } from "@/lib/db";
import { userFromRequest } from "@/lib/auth";
import type { NextRequest } from "next/server";

export async function GET(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ user: null }, { status: 401 });
  return NextResponse.json({
    user: { id: user.id, email: user.email, plan: user.plan },
    budget: await budgetFor(user.id),
  });
}

export async function POST(req: NextRequest) {
  // keeps the type import used and gives the client a cheap auth probe
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  return NextResponse.json({ user: { id: (await getUser(user.id))!.id } });
}
