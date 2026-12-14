import nodemailer from "nodemailer";

// Envío de correos desde VPO AI. Usa la misma casilla de Gmail que el resto
// de las notificaciones de la plataforma (GMAIL_USER / GMAIL_APP_PASSWORD,
// ver lib/email.ts): no hay servicio nuevo ni costo. Cada destinatario
// recibe su propio correo (no se ven entre sí), todos en la misma tanda.

export const VPO_AI_MAIL_MAX_RECIPIENTS = 80;
export const VPO_AI_MAIL_MAX_TEXT = 20_000;
export const VPO_AI_MAIL_MAX_ATTACHMENTS = 3;
// Bytes reales por adjunto (el PDF o la planilla que generó VPO AI).
export const VPO_AI_MAIL_MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

export type VpoAiMailAttachment = { filename: string; mimeType: string; data: string };

export type VpoAiMailInput = {
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  attachments?: VpoAiMailAttachment[];
  // Nombre que se muestra como remitente ("Salomé Fornasari · VPO Corp").
  fromName: string;
  replyTo?: string;
};

export type VpoAiMailResult = { sent: string[]; failed: { to: string; error: string }[] };

export function vpoAiMailEnabled(): boolean {
  return !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Texto plano → HTML simple: párrafos separados por línea en blanco,
// saltos de línea dentro del párrafo, viñetas "- ".
function textToHtml(text: string): string {
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
  return blocks
    .map((b) => {
      const lines = b.split("\n");
      if (lines.length > 1 && lines.every((l) => /^\s*[-•*]\s+/.test(l))) {
        return `<ul style="margin:0 0 14px;padding-left:20px;">${lines.map((l) => `<li>${escapeHtml(l.replace(/^\s*[-•*]\s+/, ""))}</li>`).join("")}</ul>`;
      }
      return `<p style="margin:0 0 14px;">${lines.map(escapeHtml).join("<br>")}</p>`;
    })
    .join("");
}

export async function sendVpoAiMail(input: VpoAiMailInput): Promise<VpoAiMailResult> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) throw new Error("El envío de correos no está configurado (GMAIL_USER / GMAIL_APP_PASSWORD).");
  const transporter = nodemailer.createTransport({ service: "gmail", auth: { user, pass } });

  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#15161a;max-width:640px;">${textToHtml(input.text)}</div>`;
  const attachments = (input.attachments ?? []).map((a) => ({
    filename: a.filename,
    contentType: a.mimeType,
    content: Buffer.from(a.data, "base64"),
  }));

  const result: VpoAiMailResult = { sent: [], failed: [] };
  // Todos de una vez, pero de a 5 en paralelo para no gatillar el límite
  // de Gmail por ráfaga.
  const queue = [...input.to];
  const worker = async () => {
    while (queue.length) {
      const to = queue.shift()!;
      try {
        await transporter.sendMail({
          from: { name: input.fromName, address: user },
          to,
          cc: input.cc?.length ? input.cc : undefined,
          replyTo: input.replyTo || user,
          subject: input.subject,
          text: input.text,
          html,
          attachments,
        });
        result.sent.push(to);
      } catch (err) {
        result.failed.push({ to, error: err instanceof Error ? err.message : String(err) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, input.to.length) }, worker));
  return result;
}
