import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { userFromRequest } from "@/lib/auth";

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_CHARS = 20000;

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

async function extractText(file: File): Promise<string> {
  const name = file.name || "";
  const ext = extOf(name);
  const mime = (file.type || "").toLowerCase();
  const buf = Buffer.from(await file.arrayBuffer());

  if (buf.length > MAX_BYTES) {
    throw new Error("File is too large (max 10 MB).");
  }

  if (ext === "pdf" || mime === "application/pdf") {
    // unpdf ships a PDF.js build that runs without canvas or DOMMatrix, which
    // the deployed Workers runtime does not have (pdf-parse needs both).
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    if (pdf.numPages > 200) {
      throw new Error("That PDF has too many pages (max 200).");
    }
    const result = await extractText(pdf, { mergePages: true });
    const text = Array.isArray(result.text)
      ? result.text.join("\n\n")
      : (result.text ?? "");
    return text.trim();
  }

  if (
    ext === "docx" ||
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    const mammoth = await import("mammoth");
    const result = await (mammoth as any).extractRawText({ buffer: buf });
    return (result?.value ?? "").trim();
  }

  if (
    ext === "txt" ||
    ext === "md" ||
    ext === "rtf" ||
    mime.startsWith("text/")
  ) {
    return buf.toString("utf8").trim();
  }

  throw new Error(
    "Unsupported file type. Upload a PDF, DOCX, TXT or Markdown file.",
  );
}

export async function POST(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart form data." },
      { status: 400 },
    );
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
  }

  let text: string;
  try {
    text = await extractText(file);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not read file." },
      { status: 422 },
    );
  }

  if (!text) {
    return NextResponse.json(
      { error: "No readable text found in that file." },
      { status: 422 },
    );
  }

  const truncated = text.length > MAX_CHARS;
  if (truncated) text = text.slice(0, MAX_CHARS);

  return NextResponse.json({
    filename: file.name,
    text,
    chars: text.length,
    truncated,
  });
}