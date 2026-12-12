import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { canUseVpoAi } from "@/lib/vpoAiAccess";
import { synthesizeVpoAiSpeech, vpoAiConfigured, vpoAiTtsEnabled } from "@/lib/vpoAi";

export const maxDuration = 30;

const MAX_TTS_CHARS = 1200;

// Voz de Gemini para VPO AI. Solo responde si VPO_AI_TTS está prendido —
// es una función facturable aparte (ver docs/vpo-ai.md); sin ella la
// pantalla /ai habla con la voz del dispositivo y nunca llama acá.
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!canUseVpoAi(user)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!vpoAiTtsEnabled() || !vpoAiConfigured()) {
    return NextResponse.json({ error: "La voz de Gemini no está habilitada." }, { status: 404 });
  }
  const body = await req.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return NextResponse.json({ error: "Falta el texto." }, { status: 400 });
  if (text.length > MAX_TTS_CHARS) {
    return NextResponse.json({ error: `Fragmento demasiado largo (máximo ${MAX_TTS_CHARS} caracteres).` }, { status: 400 });
  }
  try {
    const wav = await synthesizeVpoAiSpeech(text, req.signal);
    return new Response(wav, {
      headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error desconocido." }, { status: 500 });
  }
}
