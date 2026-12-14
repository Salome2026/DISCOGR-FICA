import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { canUseVpoAi, vpoAiFirstName } from "@/lib/vpoAiAccess";
import { vpoAiQuestionsDbEnabled } from "@/lib/vpoAiQuestions";
import { buildPlatformContext } from "@/lib/vpoAiContext";
import { renderVpoAiFile } from "@/lib/vpoAiFiles";
import { parseMailBody } from "@/lib/vpoAiDocs";
import { vpoAiMailEnabled } from "@/lib/vpoAiMail";
import {
  streamVpoAiReply,
  vpoAiConfigured,
  vpoAiTtsEnabled,
  vpoAiWebSearchEnabled,
  VPO_AI_HISTORY_LIMIT,
  VPO_AI_MAX_AUDIO_BYTES,
  VPO_AI_MAX_MESSAGE_CHARS,
  type VpoAiAudio,
  type VpoAiEvent,
  type VpoAiTurn,
} from "@/lib/vpoAi";

// Streaming largo: una respuesta hablada con búsqueda web puede tardar
// más que los 10-15 s por defecto de una función serverless.
export const maxDuration = 60;

// Capacidades que la pantalla necesita saber antes de hablar: si hay
// búsqueda web (cambia el texto de ayuda) y si la voz es la de Gemini
// (hay que pedir el audio a /api/ai/tts) o la del dispositivo.
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  // 404 (no 401/403) para cualquiera que no esté en la lista de
  // lib/vpoAiAccess.ts: para el resto de las cuentas VPO AI no existe.
  if (!canUseVpoAi(user)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({
    configured: vpoAiConfigured(),
    webSearch: vpoAiWebSearchEnabled(),
    tts: vpoAiTtsEnabled(),
    // Preguntas frecuentes en la base (opcional); si no, van en el navegador.
    questionsDb: vpoAiQuestionsDbEnabled(),
    // Envío de correos desde la tarjeta (misma casilla Gmail de la plataforma).
    mail: vpoAiMailEnabled(),
  });
}

function parseHistory(raw: unknown): VpoAiTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: VpoAiTurn[] = [];
  for (const t of raw) {
    const role = t?.role === "user" || t?.role === "model" ? t.role : null;
    const content = typeof t?.content === "string" ? t.content.trim() : "";
    if (role && content) turns.push({ role, content: content.slice(0, VPO_AI_MAX_MESSAGE_CHARS) });
  }
  // Gemini exige que el historial alterne user/model y arranque con user.
  const alternating: VpoAiTurn[] = [];
  for (const t of turns.slice(-VPO_AI_HISTORY_LIMIT)) {
    const last = alternating[alternating.length - 1];
    if (!last && t.role !== "user") continue;
    if (last && last.role === t.role) {
      last.content = `${last.content}\n${t.content}`;
      continue;
    }
    alternating.push({ ...t });
  }
  if (alternating.length && alternating[alternating.length - 1].role === "model") alternating.pop();
  return alternating;
}

function parseAudio(raw: unknown): VpoAiAudio | null {
  if (!raw || typeof raw !== "object") return null;
  const { mimeType, data } = raw as { mimeType?: unknown; data?: unknown };
  if (typeof mimeType !== "string" || typeof data !== "string" || !data) return null;
  if (!/^audio\/(wav|x-wav|webm|ogg|mp4|mpeg|aac|flac)$/.test(mimeType)) return null;
  // base64 → bytes ≈ 3/4 de los caracteres.
  if ((data.length * 3) / 4 > VPO_AI_MAX_AUDIO_BYTES) return null;
  return { mimeType, data };
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  // 404 (no 401/403) para cualquiera que no esté en la lista de
  // lib/vpoAiAccess.ts: para el resto de las cuentas VPO AI no existe.
  if (!canUseVpoAi(user)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!vpoAiConfigured()) {
    return NextResponse.json({ error: "GEMINI_API_KEY no está configurado todavía." }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const audio = parseAudio(body?.audio);
  if (!message && !audio) {
    return NextResponse.json({ error: "Falta el mensaje (texto o audio)." }, { status: 400 });
  }
  if (message.length > VPO_AI_MAX_MESSAGE_CHARS) {
    return NextResponse.json({ error: `El mensaje es demasiado largo (máximo ${VPO_AI_MAX_MESSAGE_CHARS} caracteres).` }, { status: 400 });
  }
  const history = parseHistory(body?.history);
  const rawName = (user as unknown as { name?: unknown }).name;
  const userName = vpoAiFirstName(typeof rawName === "string" ? rawName : null);

  // Datos reales de la plataforma si se habla de una artista cargada (la
  // pregunta actual y los últimos turnos, para que "y para ella..." siga
  // teniendo contexto). Con tope de tiempo: nunca demora la respuesta.
  const platformContext = await buildPlatformContext([message, ...history.slice(-4).map((h) => h.content)]).catch(() => null);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (ev: VpoAiEvent | { file: Awaited<ReturnType<typeof renderVpoAiFile>> } | { mail: { to: string[]; cc: string[]; subject: string; text: string } }) =>
        controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
      try {
        for await (const ev of streamVpoAiReply({ history, message: message || null, audio, userName, platformContext, signal: req.signal })) {
          if ("document" in ev) {
            if (ev.document.kind === "mail") {
              // Correo listo para enviar: viaja como tarjeta, se manda
              // recién cuando la persona toca "Enviar" (POST /api/ai/mail).
              send({ mail: { ...parseMailBody(ev.document.body), subject: ev.document.title } });
              continue;
            }
            // El bloque del modelo se convierte acá en el archivo real
            // (PDF o XLSX) y viaja en base64 dentro del mismo stream.
            try {
              send({ file: await renderVpoAiFile({ ...ev.document, kind: ev.document.kind }, userName) });
            } catch (err) {
              console.error("[vpo-ai] no se pudo generar el archivo:", err);
              send({ error: "No pude generar el archivo; te dejo el contenido como texto." });
              send({ text: "\n\n" + ev.document.body });
            }
            continue;
          }
          send(ev);
        }
      } catch (err) {
        if (!req.signal.aborted) {
          const msg = err instanceof Error ? err.message : "";
          console.error("[vpo-ai] error:", msg || err);
          // A la pantalla va un mensaje en castellano, nunca el JSON crudo de la API.
          send({ error: /saturado|sin cupo|no respondió|no está disponible|high demand|UNAVAILABLE|RESOURCE_EXHAUSTED|Gemini API error/i.test(msg) ? "Los modelos están saturados en este momento. Probá de nuevo en unos segundos." : msg || "Error desconocido." });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      // Que ningún proxy intermedio junte los chunks antes de entregarlos.
      "X-Accel-Buffering": "no",
    },
  });
}
