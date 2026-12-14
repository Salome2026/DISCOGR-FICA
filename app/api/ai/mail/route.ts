import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { canUseVpoAi, vpoAiFirstName } from "@/lib/vpoAiAccess";
import { extractEmails } from "@/lib/vpoAiDocs";
import {
  sendVpoAiMail,
  vpoAiMailEnabled,
  VPO_AI_MAIL_MAX_ATTACHMENTS,
  VPO_AI_MAIL_MAX_ATTACHMENT_BYTES,
  VPO_AI_MAIL_MAX_RECIPIENTS,
  VPO_AI_MAIL_MAX_TEXT,
  type VpoAiMailAttachment,
} from "@/lib/vpoAiMail";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Envía el correo que VPO AI dejó en una tarjeta, cuando la persona toca
// "Enviar": nunca se manda nada sin ese toque. Un correo por destinatario,
// todos en la misma tanda.
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!canUseVpoAi(user)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!vpoAiMailEnabled()) {
    return NextResponse.json({ error: "El envío de correos no está configurado en este entorno (faltan GMAIL_USER y GMAIL_APP_PASSWORD)." }, { status: 400 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Cuerpo inválido." }, { status: 400 });
  }
  const to = extractEmails(Array.isArray(body.to) ? body.to.join(",") : String(body.to ?? ""));
  const cc = extractEmails(Array.isArray(body.cc) ? body.cc.join(",") : String(body.cc ?? "")).filter((e) => !to.includes(e));
  const subject = String(body.subject ?? "").trim().slice(0, 200);
  const text = String(body.text ?? "").trim();
  if (!to.length) return NextResponse.json({ error: "Falta al menos un destinatario válido." }, { status: 400 });
  if (to.length > VPO_AI_MAIL_MAX_RECIPIENTS) return NextResponse.json({ error: `Máximo ${VPO_AI_MAIL_MAX_RECIPIENTS} destinatarios por tanda.` }, { status: 400 });
  if (!subject) return NextResponse.json({ error: "Falta el asunto." }, { status: 400 });
  if (!text) return NextResponse.json({ error: "Falta el texto del correo." }, { status: 400 });
  if (text.length > VPO_AI_MAIL_MAX_TEXT) return NextResponse.json({ error: "El texto es demasiado largo." }, { status: 400 });

  const attachments: VpoAiMailAttachment[] = [];
  if (Array.isArray(body.attachments)) {
    for (const raw of body.attachments.slice(0, VPO_AI_MAIL_MAX_ATTACHMENTS)) {
      const a = raw as Partial<VpoAiMailAttachment>;
      if (!a || typeof a.data !== "string" || typeof a.filename !== "string") continue;
      if (a.data.length * 0.75 > VPO_AI_MAIL_MAX_ATTACHMENT_BYTES) {
        return NextResponse.json({ error: `El adjunto ${a.filename} supera los 8 MB.` }, { status: 400 });
      }
      attachments.push({
        filename: a.filename.replace(/[^\w.\- ()áéíóúñÁÉÍÓÚÑ]/g, "_").slice(0, 120),
        mimeType: typeof a.mimeType === "string" ? a.mimeType : "application/octet-stream",
        data: a.data,
      });
    }
  }

  const rawName = (user as unknown as { name?: unknown }).name;
  const first = vpoAiFirstName(typeof rawName === "string" ? rawName : null);
  const fullName = typeof rawName === "string" && rawName.trim() ? rawName.trim().replace(/^\S+/, first ?? "") : first ?? "VPO Corp";
  const result = await sendVpoAiMail({
    to,
    cc,
    subject,
    text,
    attachments,
    fromName: `${fullName} · VPO Corp`,
    replyTo: typeof user?.email === "string" ? user.email : undefined,
  });
  console.log(`[vpo-ai] mail "${subject}" enviados=${result.sent.length} fallidos=${result.failed.length} adjuntos=${attachments.length}`);
  return NextResponse.json(result);
}
