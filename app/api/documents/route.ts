import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { addDocument, deleteDocument, listDocuments } from "@/lib/db";
import { userFromRequest } from "@/lib/auth";

/** The résumé / documents library, so it follows the account, not the browser. */
export async function GET(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }
  const docs = await listDocuments(user.id);
  return NextResponse.json({
    documents: docs.map((d) => ({
      id: d.id,
      kind: d.kind,
      name: d.name,
      chars: d.chars,
      createdAt: d.created_at,
      preview: d.text.slice(0, 240),
    })),
  });
}

export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    kind?: string;
    name?: string;
    text?: string;
  };
  const name = (body.name || "").trim();
  const text = (body.text || "").trim();
  if (!name || !text) {
    return NextResponse.json(
      { error: "A file name and some text are required." },
      { status: 400 },
    );
  }
  const doc = await addDocument({
    userId: user.id,
    kind: body.kind === "document" ? "document" : "resume",
    name,
    text,
  });
  return NextResponse.json({
    document: { id: doc.id, kind: doc.kind, name: doc.name, chars: doc.chars },
  });
}

export async function DELETE(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }
  await deleteDocument(user.id, id);
  return NextResponse.json({ ok: true });
}
