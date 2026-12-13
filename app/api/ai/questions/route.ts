import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { canUseVpoAi } from "@/lib/vpoAiAccess";
import { normalizeQuestion, vpoAiQuestionsDbEnabled, type SavedAnswer } from "@/lib/vpoAiQuestions";
import { deleteVpoAiQuestion, listVpoAiQuestions, upsertVpoAiQuestion } from "@/lib/db/vpoAiQuestions";

// Preguntas frecuentes de VPO AI guardadas en la base (opcional). Apagado
// por defecto: sin VPO_AI_QUESTIONS_DB=1 responde 404 y la pantalla guarda
// todo en el navegador. Ver docs/vpo-ai.md antes de prenderlo: crea la
// tabla vpo_ai_questions en la base de esa preview/producción.
async function gate(req: NextRequest): Promise<{ email: string } | NextResponse> {
  const user = await getSessionUser(req);
  if (!canUseVpoAi(user) || !vpoAiQuestionsDbEnabled() || !user?.email) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return { email: user.email.trim().toLowerCase() };
}

export async function GET(req: NextRequest) {
  const g = await gate(req);
  if (g instanceof NextResponse) return g;
  try {
    return NextResponse.json({ questions: await listVpoAiQuestions(g.email) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const g = await gate(req);
  if (g instanceof NextResponse) return g;
  const body = await req.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || !normalizeQuestion(text)) return NextResponse.json({ error: "Falta la pregunta." }, { status: 400 });
  let answer: SavedAnswer | undefined;
  if (body?.answer && typeof body.answer.text === "string" && body.answer.text.trim()) {
    answer = {
      text: body.answer.text.slice(0, 8000),
      sources: Array.isArray(body.answer.sources)
        ? body.answer.sources
            .filter((s: unknown) => s && typeof (s as { uri?: unknown }).uri === "string")
            .slice(0, 10)
            .map((s: { uri: string; title?: string }) => ({ uri: s.uri, title: typeof s.title === "string" ? s.title : s.uri }))
        : undefined,
      at: typeof body.answer.at === "string" && !Number.isNaN(Date.parse(body.answer.at)) ? body.answer.at : new Date().toISOString(),
    };
  }
  try {
    await upsertVpoAiQuestion(g.email, text, answer);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const g = await gate(req);
  if (g instanceof NextResponse) return g;
  const norm = req.nextUrl.searchParams.get("norm") || "";
  if (!norm) return NextResponse.json({ error: "Falta norm." }, { status: 400 });
  try {
    await deleteVpoAiQuestion(g.email, norm);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error" }, { status: 500 });
  }
}
