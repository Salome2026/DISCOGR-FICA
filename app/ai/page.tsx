"use client";

import { useCallback, useEffect, useRef, useState , useSyncExternalStore } from "react";
import { notFound, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import VpoAiLogo from "@/app/components/VpoAiLogo";
import { canUseVpoAi, vpoAiFirstName } from "@/lib/vpoAiAccess";
import {
  blobToBase64,
  createBrowserSpeaker,
  createGeminiSpeaker,
  createSentenceChunker,
  preloadVoices,
  speechRecognitionSupported,
  startLiveTranscriber,
  startMicCapture,
  type LiveTranscriber,
  type MicCapture,
  type Speaker,
} from "./audio";
import {
  deleteRemoteQuestion,
  fetchRemoteQuestions,
  formatSavedAt,
  loadQuestions,
  mergeQuestions,
  pushRemoteQuestion,
  recordAnswer,
  recordQuestion,
  removeQuestion,
  saveQuestions,
  type SavedQuestion,
} from "./questions";

// VPO AI — pantalla de conversación por voz. Cuatro estados internos:
// Reposo (esperando), Escucha (micrófono abierto, ondas con el nivel real
// de la voz y transcripción en vivo), Proceso (pensando/buscando, con la
// respuesta apareciendo en texto a medida que llega del servidor) y Voz
// (leyendo la respuesta con la voz del dispositivo, o la de Gemini si está
// habilitada). La fila con los nombres de los estados se sacó a pedido de
// Salomé: el estado se ve en el botón, las ondas y el texto de ayuda, y la
// conversación ocupa toda la pantalla, con el logo VPO AI de marca de agua
// atrás.
//
// Flujo de un turno: tap en el micrófono → getUserMedia + reconocimiento
// de voz nativo del navegador para el texto en vivo + grabación cruda a
// WAV. Se corta solo tras ~1 s de silencio (o con otro tap). Si el
// navegador transcribió, se manda el texto (más rápido); si no pudo (sin
// SpeechRecognition, o no devolvió nada), se manda el WAV y Gemini
// transcribe y responde en la misma llamada. La respuesta llega en
// streaming (NDJSON, ver app/api/ai/chat/route.ts) y se muestra palabra a
// palabra; con la voz de Gemini activa, además se lee desde la primera
// oración completa sin esperar el final.

type Phase = "idle" | "listening" | "processing" | "speaking";
type Source = { title: string; uri: string };
// ms: tiempo hasta la primera palabra de esa respuesta (se muestra chico
// debajo, Salomé pidió dos segundos como máximo y así lo ve ella misma).
// savedAt: la respuesta salió de una pregunta rápida guardada, sin ir al
// modelo; question: la pregunta a la que responde (para "Actualizar").
type Turn = {
  id: string;
  role: "user" | "model";
  content: string;
  sources?: Source[];
  queries?: string[];
  pending?: boolean;
  ms?: number;
  savedAt?: string;
  question?: string;
  // Archivo que VPO AI entregó con esta respuesta (PDF o planilla), en base64.
  file?: AiFile;
  // Correo que VPO AI dejó listo: se manda cuando la persona toca "Enviar".
  mail?: AiMail;
};
type AiFile = { kind: "pdf" | "xlsx"; title: string; filename: string; mimeType: string; data: string };
type AiMail = { to: string[]; cc: string[]; subject: string; text: string };
type Capabilities = { configured: boolean; webSearch: boolean; tts: boolean; questionsDb?: boolean; mail?: boolean };

const PHASE_LABEL: Record<Phase, string> = { idle: "Reposo", listening: "Escucha", processing: "Proceso", speaking: "Voz" };

// Corte por silencio: lo justo para una pausa entre frases sin que se
// sienta que "no termina de escuchar".
const SILENCE_MS = 1000;
// Mientras el reconocimiento siga cambiando el texto provisorio, la persona
// está hablando aunque el nivel del micrófono baje entre palabras: no se
// corta hasta que el texto quede quieto este tiempo. Evita mandar la
// pregunta por la mitad (y que la respuesta a la primera no sirva).
const TRANSCRIPT_GRACE_MS = 450;
const MAX_LISTEN_MS = 60_000;
const SPEECH_LEVEL = 0.012;
const BARS = 48;

const STYLES = `
  .vpoai { position:relative; height:100vh; height:100dvh; background:#000; color:#f5f5f7; font-family: var(--font-display);
    display:flex; flex-direction:column; align-items:stretch; overflow:hidden;
    padding: calc(env(safe-area-inset-top, 0px) + 18px) 0 calc(env(safe-area-inset-bottom, 0px) + 14px); }
  .vpoai::before { content:""; position:absolute; inset:0; pointer-events:none;
    background: radial-gradient(ellipse 70% 40% at 50% 100%, rgba(63,198,209,.10), transparent 70%),
                radial-gradient(ellipse 60% 30% at 50% 0%, rgba(255,255,255,.04), transparent 70%); }
  .vpoai-head { position:relative; z-index:1; display:flex; flex-direction:column; align-items:center; gap:10px; padding: 24px 16px 8px; }
  .vpoai-watermark { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; pointer-events:none; z-index:0;
    opacity:.085; transform: translateY(-6%); }
  .vpoai-watermark .vpoai-logo { gap:0; }
  .vpoai-watermark .vpoai-logo-mark, .vpoai-watermark .vpoai-logo-ai { filter:none; }
  .vpoai-feed, .vpoai-wave, .vpoai-controls { position:relative; z-index:1; }
  .vpoai-reset { position:absolute; top:-4px; right:112px; background:transparent; border:1px solid rgba(255,255,255,.14);
    color:#a9a9b0; border-radius:999px; padding:6px 12px; font-size:11.5px; cursor:pointer; letter-spacing:.04em; }
  .vpoai-reset:hover { color:#fff; border-color:rgba(255,255,255,.4); }
  .vpoai-voice { position:absolute; top:-6px; right:14px; display:inline-flex; align-items:center; gap:7px; background:transparent;
    border:1px solid rgba(255,255,255,.14); color:#a9a9b0; border-radius:999px; padding:6px 11px 6px 9px; font-size:11.5px; cursor:pointer;
    letter-spacing:.04em; -webkit-tap-highlight-color: transparent; }
  .vpoai-voice svg { width:15px; height:15px; }
  .vpoai-voice.off { color:#edbab6; border-color:rgba(237,186,182,.35); }
  .vpoai-voice:hover { color:#fff; border-color:rgba(255,255,255,.4); }
  .vpoai-file { display:flex; align-items:center; gap:12px; margin-top:2px; padding:11px 13px; border-radius:14px; max-width:100%;
    background:rgba(63,198,209,.08); border:1px solid rgba(63,198,209,.3); }
  .vpoai-file-icon { width:36px; height:44px; border-radius:6px; background:#15161a; border:1px solid rgba(255,255,255,.14); display:flex;
    align-items:center; justify-content:center; font-size:10px; font-weight:700; letter-spacing:.08em; color:#3fc6d1; flex:0 0 auto; }
  .vpoai-file-body { min-width:0; flex:1; }
  .vpoai-file-title { font-size:14px; color:#fff; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .vpoai-file-actions { display:flex; gap:8px; margin-top:6px; flex-wrap:wrap; }
  .vpoai-file-actions button { background:rgba(255,255,255,.1); border:1px solid rgba(255,255,255,.16); color:#fff; border-radius:999px;
    padding:6px 12px; font-size:12.5px; font-weight:600; cursor:pointer; font-family:inherit; }
  .vpoai-file-actions button:hover { background:rgba(255,255,255,.18); }
  .vpoai-mail { margin-top:2px; padding:13px 14px; border-radius:14px; background:rgba(255,255,255,.04); border:1px solid rgba(63,198,209,.3); max-width:100%; }
  .vpoai-mail-head { font-size:11px; letter-spacing:.12em; text-transform:uppercase; color:#3fc6d1; margin-bottom:8px; }
  .vpoai-mail label { display:block; font-size:11.5px; color:#8a8a92; margin:8px 0 3px; letter-spacing:.04em; }
  .vpoai-mail input, .vpoai-mail textarea { width:100%; box-sizing:border-box; background:#0d0d10; border:1px solid rgba(255,255,255,.12); color:#fff;
    border-radius:10px; padding:8px 10px; font-size:14px; font-family:inherit; line-height:1.4; }
  .vpoai-mail textarea { min-height:160px; resize:vertical; }
  .vpoai-mail textarea.to { min-height:48px; }
  .vpoai-mail-foot { display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-top:12px; }
  .vpoai-mail-foot .send { background:#3fc6d1; color:#07090a; border:0; border-radius:999px; padding:9px 16px; font-size:13.5px; font-weight:700; cursor:pointer; font-family:inherit; }
  .vpoai-mail-foot .send[disabled] { opacity:.5; cursor:default; }
  .vpoai-mail-foot .attach { display:flex; align-items:center; gap:6px; font-size:12.5px; color:#c9c9cf; }
  .vpoai-mail-status { font-size:12.5px; color:#9ad9df; margin-top:8px; white-space:pre-wrap; }
  .vpoai-mail-status.err { color:#edbab6; }
  .vpoai-feed { position:relative; flex:1; min-height:0; overflow-y:auto; padding: 8px 18px 12px; display:flex; flex-direction:column; gap:14px;
    max-width:760px; width:100%; margin:0 auto; -webkit-overflow-scrolling:touch; scrollbar-width:thin; }
  .vpoai-welcome { margin:auto; text-align:center; color:#8e8f95; font-size:14.5px; line-height:1.6; max-width:420px; padding:0 12px; }
  .vpoai-welcome strong { color:#f5f5f7; font-weight:600; }
  .vpoai-turn { display:flex; flex-direction:column; gap:6px; max-width:92%; animation: vpoai-in .25s var(--ease-out) both; }
  .vpoai-turn.user { align-self:flex-end; align-items:flex-end; }
  .vpoai-turn.model { align-self:flex-start; align-items:flex-start; }
  .vpoai-who { font-size:10.5px; letter-spacing:.18em; text-transform:uppercase; color:#6f6f77; padding:0 4px; }
  .vpoai-bubble { font-size:16px; line-height:1.55; white-space:pre-wrap; word-break:break-word; padding:11px 15px; border-radius:18px; }
  .vpoai-turn.user .vpoai-bubble { background: var(--accent-glass-bg); border:1px solid var(--accent-glass-border); color:#fff; border-bottom-right-radius:6px; }
  .vpoai-turn.user .vpoai-bubble.pending { color:#c9c9cf; font-style:italic; }
  .vpoai-turn.model .vpoai-bubble { background:rgba(255,255,255,.045); border:1px solid rgba(255,255,255,.08); border-bottom-left-radius:6px; }
  .vpoai-turn.model .vpoai-bubble:empty::after { content:"…"; color:#6f6f77; }
  .vpoai-live { align-self:center; text-align:center; font-size:20px; line-height:1.45; color:#fff; padding:6px 12px; min-height:30px; max-width:640px; }
  .vpoai-live .interim { color:#8e8f95; }
  .vpoai-live.placeholder { color:#6f6f77; font-size:15px; }
  .vpoai-meta { display:flex; align-items:center; gap:8px; font-size:11px; color:#6f6f77; padding:0 4px; letter-spacing:.02em; }
  .vpoai-meta button { background:transparent; border:none; color:#9fd9de; font:inherit; cursor:pointer; padding:0; text-decoration:underline; text-underline-offset:2px; }
  .vpoai-meta button:hover { color:#fff; }
  .vpoai-quick { display:flex; flex-direction:column; gap:8px; width:100%; max-width:640px; margin:0 auto; }
  .vpoai-quick-title { font-size:10.5px; letter-spacing:.18em; text-transform:uppercase; color:#6f6f77; text-align:center; }
  .vpoai-chips { display:flex; flex-wrap:wrap; justify-content:center; gap:8px; }
  .vpoai-chips.row { flex-wrap:nowrap; justify-content:flex-start; overflow-x:auto; padding:2px 2px 6px; scrollbar-width:none; -webkit-overflow-scrolling:touch; }
  .vpoai-chips.row::-webkit-scrollbar { display:none; }
  .vpoai-chip { display:inline-flex; align-items:center; gap:6px; max-width:100%; background:rgba(255,255,255,.05); border:1px solid rgba(255,255,255,.14);
    color:#e8e8ec; border-radius:999px; padding:8px 8px 8px 13px; font-size:13px; line-height:1.3; cursor:pointer; text-align:left; font-family:inherit;
    transition: border-color .2s, background .2s; -webkit-tap-highlight-color: transparent; flex:0 0 auto; }
  .vpoai-chips.row .vpoai-chip { max-width:260px; }
  .vpoai-chip:hover { border-color:rgba(255,255,255,.4); background:rgba(255,255,255,.08); }
  .vpoai-chip span.q { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .vpoai-chip i { width:5px; height:5px; border-radius:50%; background:#3fc6d1; flex:0 0 auto; box-shadow:0 0 6px rgba(63,198,209,.8); }
  .vpoai-chip b { width:20px; height:20px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; color:#8e8f95; font-weight:400; font-size:14px; flex:0 0 auto; }
  .vpoai-chip b:hover { background:rgba(255,255,255,.12); color:#fff; }
  .vpoai-sources { display:flex; flex-wrap:wrap; gap:6px; padding:0 2px; }
  .vpoai-source { font-size:11px; color:#a9a9b0; text-decoration:none; padding:4px 9px; border-radius:999px; border:1px solid rgba(255,255,255,.12);
    background:rgba(255,255,255,.03); max-width:260px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .vpoai-source:hover { color:#fff; border-color:rgba(255,255,255,.35); }
  .vpoai-wave { position:relative; width:100%; max-width:720px; margin:0 auto; height:96px; display:block; }
  .vpoai-wave canvas { width:100%; height:100%; display:block; }
  .vpoai-controls { display:flex; flex-direction:column; align-items:center; gap:14px; padding: 10px 16px 0; }
  .vpoai-mic-wrap { position:relative; width:112px; height:112px; display:flex; align-items:center; justify-content:center; }
  .vpoai-ring { position:absolute; inset:0; border-radius:50%; border:1.5px solid rgba(255,255,255,.22); opacity:0; pointer-events:none; }
  .vpoai-mic-wrap.listening .vpoai-ring { animation: vpoai-ring 1.6s ease-out infinite; }
  .vpoai-mic-wrap.listening .vpoai-ring.r2 { animation-delay:.55s; }
  .vpoai-mic-wrap.processing .vpoai-ring { opacity:1; border-color:transparent; border-top-color:rgba(255,255,255,.7); animation: vpoai-spin 1s linear infinite; }
  .vpoai-mic-wrap.speaking .vpoai-ring { opacity:1; border-color:rgba(63,198,209,.45); animation: vpoai-breathe 1.8s ease-in-out infinite; }
  .vpoai-mic { width:78px; height:78px; border-radius:50%; background:#fff; border:none; cursor:pointer; display:flex; align-items:center; justify-content:center;
    box-shadow: 0 0 0 1px rgba(255,255,255,.1), 0 14px 40px rgba(255,255,255,.18), 0 0 60px rgba(63,198,209,.12);
    transition: transform .15s var(--ease-out), box-shadow .25s; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
  .vpoai-mic:active { transform:scale(.94); }
  .vpoai-mic:disabled { opacity:.5; cursor:default; }
  .vpoai-mic svg { width:30px; height:30px; }
  .vpoai-mic-wrap.listening .vpoai-mic { box-shadow: 0 0 0 6px rgba(255,255,255,.1), 0 14px 40px rgba(255,255,255,.3); }
  .vpoai-hint { font-size:12.5px; color:#6f6f77; text-align:center; min-height:18px; letter-spacing:.02em; }
  .vpoai-hint.err { color:#edbab6; }
  .vpoai-type { display:flex; gap:8px; width:100%; max-width:560px; }
  .vpoai-type input { flex:1; background:rgba(255,255,255,.05); border:1px solid rgba(255,255,255,.12); border-radius:999px; padding:11px 16px;
    color:#f5f5f7; font-size:14px; font-family:inherit; outline:none; }
  .vpoai-type input:focus { border-color:rgba(255,255,255,.4); }
  .vpoai-type button { background:rgba(255,255,255,.1); border:1px solid rgba(255,255,255,.16); color:#fff; border-radius:999px; padding:0 16px; font-size:13px; font-weight:600; cursor:pointer; }
  .vpoai-type button:disabled { opacity:.4; cursor:default; }
  @keyframes vpoai-ring { 0% { transform:scale(.7); opacity:.8; } 100% { transform:scale(1.25); opacity:0; } }
  @keyframes vpoai-spin { to { transform:rotate(360deg); } }
  @keyframes vpoai-breathe { 0%,100% { transform:scale(.92); opacity:.5; } 50% { transform:scale(1.04); opacity:1; } }
  @keyframes vpoai-blink { 0%,100% { opacity:1; } 50% { opacity:.25; } }
  @keyframes vpoai-in { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:none; } }
  @media (max-width:640px) {
    .vpoai-head { padding: 30px 12px 4px; }
    .vpoai-bubble { font-size:15px; }
    .vpoai-live { font-size:18px; }
    .vpoai-wave { height:84px; }
  }
  @media (prefers-reduced-motion: reduce) { .vpoai-ring, .vpoai-turn { animation:none !important; } }
`;

function formatSeconds(ms: number): string {
  return (ms / 1000).toFixed(1).replace(".", ",");
}

// Chip de pregunta rápida: el punto celeste indica que ya tiene respuesta
// guardada (sale al instante); la × la saca de la lista.
function QuickChip({ q, onAsk, onForget }: { q: SavedQuestion; onAsk: (q: SavedQuestion) => void; onForget: (q: SavedQuestion) => void }) {
  return (
    <button type="button" className="vpoai-chip" onClick={() => onAsk(q)} title={q.answer ? "Respuesta guardada: sale al instante" : "Preguntar"}>
      {q.answer && <i aria-hidden />}
      <span className="q">{q.text}</span>
      <b
        role="button"
        aria-label={`Quitar "${q.text}" de las preguntas rápidas`}
        onClick={(e) => {
          e.stopPropagation();
          onForget(q);
        }}
      >
        ×
      </b>
    </button>
  );
}

const VOICE_KEY = "vpoai:voice";
const VOICE_EVENT = "vpoai:voice-change";
function readVoice(): boolean {
  try {
    return window.localStorage.getItem(VOICE_KEY) !== "off";
  } catch {
    return true;
  }
}
function writeVoice(on: boolean) {
  try {
    window.localStorage.setItem(VOICE_KEY, on ? "on" : "off");
  } catch {}
  window.dispatchEvent(new Event(VOICE_EVENT));
}
function subscribeVoice(cb: () => void) {
  window.addEventListener(VOICE_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(VOICE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

function base64ToBlob(data: string, mimeType: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

// Tarjeta del archivo entregado: abrir/descargar, y "Enviar" con la hoja de
// compartir del teléfono (WhatsApp, mail, AirDrop) donde el navegador lo
// permite.
function FileCard({ file }: { file: AiFile }) {
  // La tarjeta solo aparece en el cliente, después de una respuesta: se puede
  // consultar la hoja de compartir al montar.
  const [canShare] = useState(() => {
    try {
      const f = new File([base64ToBlob(file.data, file.mimeType)], file.filename, { type: file.mimeType });
      return !!navigator.share && !!navigator.canShare?.({ files: [f] });
    } catch {
      return false;
    }
  });
  const download = () => {
    const url = URL.createObjectURL(base64ToBlob(file.data, file.mimeType));
    const a = document.createElement("a");
    a.href = url;
    a.download = file.filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const share = async () => {
    try {
      const f = new File([base64ToBlob(file.data, file.mimeType)], file.filename, { type: file.mimeType });
      await navigator.share({ files: [f], title: file.title });
    } catch {
      // Cancelado o no soportado: queda la descarga.
    }
  };
  return (
    <div className="vpoai-file">
      <div className="vpoai-file-icon">{file.kind === "pdf" ? "PDF" : "XLSX"}</div>
      <div className="vpoai-file-body">
        <div className="vpoai-file-title" title={file.title}>{file.title}</div>
        <div className="vpoai-file-actions">
          <button type="button" onClick={download}>{file.kind === "pdf" ? "Abrir PDF" : "Descargar planilla"}</button>
          {canShare && (
            <button type="button" onClick={() => void share()}>
              Enviar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// Tarjeta del correo: destinatarios, asunto y texto editables, adjunto
// opcional (el PDF o planilla de la misma respuesta) y un solo botón que
// manda todo de una vez, un correo por destinatario.
function MailCard({ mail, file, enabled }: { mail: AiMail; file?: AiFile; enabled: boolean }) {
  const [to, setTo] = useState(mail.to.join(", "));
  const [cc, setCc] = useState(mail.cc.join(", "));
  const [subject, setSubject] = useState(mail.subject);
  const [text, setText] = useState(mail.text);
  const [attach, setAttach] = useState(!!file);
  const [state, setState] = useState<"draft" | "sending" | "sent" | "error">("draft");
  const [status, setStatus] = useState<string>("");
  const recipients = to.split(/[\s,;]+/).filter((s) => /\S+@\S+\.\S+/.test(s));
  const send = async () => {
    if (!recipients.length || state === "sending") return;
    setState("sending");
    setStatus(`Enviando a ${recipients.length} destinatario${recipients.length === 1 ? "" : "s"}…`);
    try {
      const res = await fetch("/api/ai/mail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: recipients,
          cc: cc.split(/[\s,;]+/).filter(Boolean),
          subject,
          text,
          attachments: attach && file ? [{ filename: file.filename, mimeType: file.mimeType, data: file.data }] : [],
        }),
      });
      const data = (await res.json()) as { sent?: string[]; failed?: { to: string; error: string }[]; error?: string };
      if (!res.ok || data.error) throw new Error(data.error || `Error ${res.status}`);
      const failed = data.failed ?? [];
      setState(failed.length && !(data.sent ?? []).length ? "error" : "sent");
      setStatus(
        `Enviados: ${(data.sent ?? []).length}.` +
          (failed.length ? `\nNo salieron (${failed.length}): ${failed.map((f) => f.to).join(", ")}.` : "") +
          (attach && file ? ` Con adjunto: ${file.filename}.` : "")
      );
    } catch (err) {
      setState("error");
      setStatus(err instanceof Error ? err.message : "No se pudo enviar.");
    }
  };
  return (
    <div className="vpoai-mail">
      <div className="vpoai-mail-head">Correo listo para enviar</div>
      <label htmlFor="vpoai-mail-to">Para ({recipients.length})</label>
      <textarea id="vpoai-mail-to" className="to" value={to} onChange={(e) => setTo(e.target.value)} placeholder="direccion@ejemplo.com, otra@ejemplo.com" disabled={state === "sent"} />
      {(cc || mail.cc.length > 0) && (
        <>
          <label htmlFor="vpoai-mail-cc">CC</label>
          <input id="vpoai-mail-cc" value={cc} onChange={(e) => setCc(e.target.value)} disabled={state === "sent"} />
        </>
      )}
      <label htmlFor="vpoai-mail-subject">Asunto</label>
      <input id="vpoai-mail-subject" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={state === "sent"} />
      <label htmlFor="vpoai-mail-text">Mensaje</label>
      <textarea id="vpoai-mail-text" value={text} onChange={(e) => setText(e.target.value)} disabled={state === "sent"} />
      <div className="vpoai-mail-foot">
        <button type="button" className="send" onClick={() => void send()} disabled={!enabled || !recipients.length || !subject.trim() || !text.trim() || state === "sending" || state === "sent"}>
          {state === "sent" ? "Enviado" : state === "sending" ? "Enviando…" : `Enviar a todos (${recipients.length})`}
        </button>
        {file && (
          <label className="attach" htmlFor="vpoai-mail-attach">
            <input id="vpoai-mail-attach" type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} disabled={state === "sent"} />
            Adjuntar {file.filename}
          </label>
        )}
      </div>
      {!enabled && <div className="vpoai-mail-status err">El envío de correos no está habilitado en este entorno (faltan GMAIL_USER y GMAIL_APP_PASSWORD para preview). Podés copiar el texto.</div>}
      {status && <div className={`vpoai-mail-status${state === "error" ? " err" : ""}`}>{status}</div>}
    </div>
  );
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

export default function VpoAiPage() {
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const sessionUser = session?.user as { email?: string | null; roles?: string[]; invalid?: boolean } | undefined;
  const invalid = sessionUser?.invalid;
  const roles = sessionUser?.roles ?? [];
  const allowed = canUseVpoAi(sessionUser);
  const authorized = sessionStatus === "authenticated" && !invalid && allowed;
  const firstName = vpoAiFirstName(session?.user?.name);
  const email = sessionUser?.email?.trim().toLowerCase() ?? null;

  const [phase, setPhase] = useState<Phase>("idle");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [liveFinal, setLiveFinal] = useState("");
  const [liveInterim, setLiveInterim] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [caps, setCaps] = useState<Capabilities | null>(null);
  // Preguntas rápidas (ver ./questions.ts): se cargan del navegador apenas
  // hay sesión y se guardan en cada cambio.
  const [quick, setQuick] = useState<SavedQuestion[]>([]);
  // Voz encendida/apagada (botón arriba a la izquierda): apagada = solo
  // texto. Se recuerda en el navegador (store externo para que el servidor
  // renderice "encendida" sin desajustes de hidratación).
  const voiceOn = useSyncExternalStore(subscribeVoice, readVoice, () => true);
  const quickRef = useRef<SavedQuestion[]>([]);
  const quickLoaded = useRef(false);

  const phaseRef = useRef<Phase>("idle");
  const captureRef = useRef<MicCapture | null>(null);
  const transcriberRef = useRef<LiveTranscriber | null>(null);
  const transcriberEnd = useRef<{ promise: Promise<string>; resolve: (t: string) => void } | null>(null);
  const liveFinalRef = useRef("");
  const liveInterimRef = useRef("");
  const transcriptChangedAt = useRef(0);
  const silenceTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const speakerRef = useRef<Speaker | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const turnsRef = useRef<Turn[]>([]);
  const feedRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const updatePhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  useEffect(() => {
    if (sessionStatus === "unauthenticated" || (sessionStatus === "authenticated" && (invalid || roles.length === 0))) {
      router.replace("/");
    }
  }, [sessionStatus, invalid, roles.length, router]);

  // Cuenta logueada y válida pero que no es la habilitada para VPO AI (ver
  // lib/vpoAiAccess.ts, por email, sin importar el rol): 404, como si la
  // pantalla no existiera. Nunca se la manda a otro módulo.
  if (sessionStatus === "authenticated" && !invalid && roles.length > 0 && !allowed) {
    notFound();
  }

  useEffect(() => {
    if (!authorized) return;
    preloadVoices();
    fetch("/api/ai/chat")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Capabilities | null) => d && setCaps(d))
      .catch(() => {});
  }, [authorized]);

  const toggleVoice = useCallback(() => {
    const next = !readVoice();
    writeVoice(next);
    if (!next && speakerRef.current) {
      // "Que se calle": corta la lectura en el acto y queda el texto.
      speakerRef.current.cancel();
      speakerRef.current = null;
      if (phaseRef.current === "speaking") updatePhase("idle");
    }
  }, [updatePhase]);

  useEffect(() => {
    if (!authorized || !email || quickLoaded.current) return;
    quickLoaded.current = true;
    const local = loadQuestions(email);
    quickRef.current = local;
    setQuick(local);
  }, [authorized, email]);

  // Con la base habilitada en el servidor, lo guardado ahí se une a lo del
  // navegador (otro dispositivo, otro navegador).
  useEffect(() => {
    if (!authorized || !email || !caps?.questionsDb) return;
    fetchRemoteQuestions().then((remote) => {
      if (!remote) return;
      const merged = mergeQuestions(quickRef.current, remote);
      quickRef.current = merged;
      setQuick(merged);
    });
  }, [authorized, email, caps?.questionsDb]);

  const updateQuick = useCallback(
    (fn: (list: SavedQuestion[]) => SavedQuestion[]) => {
      const next = fn(quickRef.current);
      quickRef.current = next;
      setQuick(next);
      if (email) saveQuestions(email, next);
    },
    [email]
  );

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight });
  }, [turns, liveFinal, liveInterim, phase]);

  // Limpieza total al salir de la pantalla: micrófono cerrado, voz
  // cortada, request abortado.
  useEffect(() => {
    return () => {
      if (silenceTimer.current) clearInterval(silenceTimer.current);
      transcriberRef.current?.abort();
      captureRef.current?.stop();
      speakerRef.current?.cancel();
      abortRef.current?.abort();
    };
  }, []);

  // --- Ondas ---------------------------------------------------------------
  // Depende de `authorized` porque el canvas recién se monta cuando la
  // sesión está confirmada: si el efecto corriera una sola vez, al primer
  // render (sin canvas) no encontraría nada que dibujar y no volvería a
  // intentarlo.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const freq = new Uint8Array(512);
    const smooth = new Float32Array(BARS);
    const start = performance.now();

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const p = phaseRef.current;
      const t = (performance.now() - start) / 1000;
      let analyser: AnalyserNode | null = null;
      if (p === "listening") analyser = captureRef.current?.analyser ?? null;
      else if (p === "speaking") analyser = speakerRef.current?.analyser() ?? null;

      const target = new Float32Array(BARS);
      if (analyser) {
        analyser.getByteFrequencyData(freq);
        const sampleRate = analyser.context.sampleRate;
        const binHz = sampleRate / analyser.fftSize;
        // Banda de la voz (~80 Hz a ~4 kHz) repartida en escala cuadrática,
        // así los graves no se comen todas las barras.
        const maxBin = Math.min(freq.length - 1, Math.floor(4000 / binHz));
        const minBin = Math.max(1, Math.floor(80 / binHz));
        for (let i = 0; i < BARS; i++) {
          const f = i / (BARS - 1);
          const bin = Math.round(minBin + (maxBin - minBin) * f * f);
          const bin2 = Math.min(maxBin, bin + 1);
          const v = Math.max(freq[bin], freq[bin2]) / 255;
          target[i] = Math.pow(v, 1.35);
        }
      } else if (p === "speaking") {
        // Voz del dispositivo: no hay acceso al audio, se anima una onda
        // orgánica con la cadencia de alguien hablando.
        const env = 0.55 + 0.45 * Math.sin(t * 2.1) * Math.sin(t * 0.7 + 1.3);
        for (let i = 0; i < BARS; i++) {
          const x = i / BARS;
          const shape = Math.exp(-Math.pow((x - 0.5) * 2.6, 2));
          target[i] = Math.max(0, (0.18 + 0.5 * Math.abs(Math.sin(t * 5.3 + i * 0.55)) * env) * shape);
        }
      } else if (p === "processing") {
        for (let i = 0; i < BARS; i++) target[i] = 0.06 + 0.05 * Math.sin(t * 2.4 + i * 0.28);
      } else {
        for (let i = 0; i < BARS; i++) target[i] = 0.025 + 0.012 * Math.sin(t * 1.2 + i * 0.35);
      }

      const gap = 3;
      const bw = Math.max(2, (w - gap * (BARS - 1)) / BARS);
      const mid = h / 2;
      const color =
        p === "speaking" ? "#3fc6d1" : p === "listening" ? "#ffffff" : p === "processing" ? "#9a9aa2" : "#55555c";
      ctx.fillStyle = color;
      for (let i = 0; i < BARS; i++) {
        smooth[i] += (target[i] - smooth[i]) * (target[i] > smooth[i] ? 0.5 : 0.18);
        const bh = Math.max(2, smooth[i] * h * 0.92);
        const x = i * (bw + gap);
        const r = Math.min(bw / 2, 3);
        ctx.beginPath();
        ctx.roundRect(x, mid - bh / 2, bw, bh, r);
        ctx.fill();
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [authorized]);

  // --- Escucha -------------------------------------------------------------
  const stopSilenceWatch = () => {
    if (silenceTimer.current) clearInterval(silenceTimer.current);
    silenceTimer.current = null;
  };

  const ttsOn = !!caps?.tts;
  const questionsDb = !!caps?.questionsDb;

  const send = useCallback(
    async (payload: { message?: string; audio?: { mimeType: string; data: string } }) => {
      setError(null);
      setHint(null);
      abortRef.current?.abort();
      const abort = new AbortController();
      abortRef.current = abort;

      const userId = newId();
      const modelId = newId();
      const history = turnsRef.current.filter((t) => !t.pending && t.content).map((t) => ({ role: t.role, content: t.content }));
      setTurns((prev) => [
        ...prev,
        { id: userId, role: "user", content: payload.message ?? "Escuchando lo que dijiste…", pending: !payload.message },
        { id: modelId, role: "model", content: "", question: payload.message },
      ]);
      // La pregunta se guarda como pregunta rápida apenas se manda (si vino
      // por audio, cuando llegue la transcripción).
      let askedText = payload.message ?? "";
      if (askedText) {
        updateQuick((list) => recordQuestion(list, askedText));
        if (questionsDb) pushRemoteQuestion(askedText);
      }
      const sentAt = performance.now();
      let firstWordMs: number | null = null;
      setLiveFinal("");
      setLiveInterim("");
      liveFinalRef.current = "";
      liveInterimRef.current = "";
      updatePhase("processing");

      const speakerOpts = {
        onStart: () => {
          if (phaseRef.current === "processing") updatePhase("speaking");
        },
        onIdle: () => {
          if (phaseRef.current === "speaking" || phaseRef.current === "processing") updatePhase("idle");
          speakerRef.current = null;
        },
        onError: (msg: string) => setError(msg),
      };
      // Voz de Gemini si está habilitada (VPO_AI_TTS); si no, la del
      // dispositivo (Salomé quiere que hable). La voz del dispositivo arranca
      // con fragmentos más cortos porque no cuesta una llamada por fragmento.
      speakerRef.current?.cancel();
      const speaker: Speaker | null = !readVoice() ? null : ttsOn ? createGeminiSpeaker(speakerOpts) : createBrowserSpeaker(speakerOpts);
      speakerRef.current = speaker;
      const chunker = createSentenceChunker({ minChars: ttsOn ? 80 : 36, onChunk: (c) => speaker?.enqueue(c) });

      const patchTurn = (id: string, patch: Partial<Turn> | ((t: Turn) => Partial<Turn>)) =>
        setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, ...(typeof patch === "function" ? patch(t) : patch) } : t)));

      try {
        const res = await fetch("/api/ai/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: payload.message, audio: payload.audio, history }),
          signal: abort.signal,
        });
        if (!res.ok || !res.body) {
          const d = await res.json().catch(() => null);
          throw new Error(d?.error || "VPO AI no pudo responder.");
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let gotText = false;
        let failed: string | null = null;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line) continue;
            let ev: Record<string, unknown>;
            try {
              ev = JSON.parse(line);
            } catch {
              continue;
            }
            if (typeof ev.text === "string") {
              gotText = true;
              const text = ev.text;
              if (firstWordMs === null) {
                firstWordMs = Math.round(performance.now() - sentAt);
                const ms = firstWordMs;
                patchTurn(modelId, (t) => ({ content: t.content + text, ms }));
              } else {
                patchTurn(modelId, (t) => ({ content: t.content + text }));
              }
              chunker.push(text);
            } else if (typeof ev.transcript === "string") {
              patchTurn(userId, { content: ev.transcript || "(no se entendió)", pending: false });
              if (ev.transcript && !askedText) {
                askedText = ev.transcript;
                patchTurn(modelId, { question: askedText });
                updateQuick((list) => recordQuestion(list, askedText));
                if (questionsDb) pushRemoteQuestion(askedText);
              }
            } else if (Array.isArray(ev.sources)) {
              patchTurn(modelId, { sources: ev.sources as Source[] });
            } else if (Array.isArray(ev.queries)) {
              patchTurn(modelId, { queries: ev.queries as string[] });
            } else if (ev.file && typeof ev.file === "object") {
              gotText = true;
              patchTurn(modelId, { file: ev.file as AiFile });
            } else if (ev.mail && typeof ev.mail === "object") {
              gotText = true;
              patchTurn(modelId, { mail: ev.mail as AiMail });
            } else if (typeof ev.error === "string") {
              failed = ev.error;
            }
          }
        }
        if (failed && !gotText) throw new Error(failed);
        if (failed) setError(failed);
        chunker.flush();
        patchTurn(userId, (t) => (t.pending ? { pending: false, content: "(audio)" } : {}));
        // Respuesta completa: queda guardada con la pregunta para la próxima.
        if (gotText && askedText) {
          const finished = turnsRef.current.find((t) => t.id === modelId);
          const answerText = finished?.content ?? "";
          if (answerText.trim()) {
            const answer = { text: answerText, sources: finished?.sources, at: new Date().toISOString() };
            updateQuick((list) => recordAnswer(list, askedText, answer));
            if (questionsDb) pushRemoteQuestion(askedText, answer);
          }
        }
        if (speaker && gotText) {
          speaker.finish();
        } else {
          speaker?.cancel();
          speakerRef.current = null;
          updatePhase("idle");
        }
      } catch (err) {
        if (abort.signal.aborted) return;
        speaker?.cancel();
        speakerRef.current = null;
        setTurns((prev) => prev.filter((t) => t.id !== modelId && !(t.id === userId && t.pending)));
        setError(err instanceof Error ? err.message : "VPO AI no pudo responder.");
        updatePhase("idle");
      }
    },
    [ttsOn, questionsDb, updatePhase, updateQuick]
  );

  // Tap en una pregunta rápida: si ya tiene respuesta guardada se muestra
  // al instante (sin ir al modelo) con la fecha y un "Actualizar" para
  // pedirla de nuevo; si no, se manda como una pregunta más.
  const askQuick = useCallback(
    (q: SavedQuestion) => {
      if (phaseRef.current === "listening" || phaseRef.current === "processing") return;
      setError(null);
      setHint(null);
      if (q.answer) {
        setTurns((prev) => [
          ...prev,
          { id: newId(), role: "user", content: q.text },
          { id: newId(), role: "model", content: q.answer!.text, sources: q.answer!.sources, savedAt: q.answer!.at, question: q.text },
        ]);
        updateQuick((list) => recordQuestion(list, q.text));
        if (questionsDb) pushRemoteQuestion(q.text);
        return;
      }
      void send({ message: q.text });
    },
    [questionsDb, send, updateQuick]
  );

  const forgetQuick = useCallback(
    (q: SavedQuestion) => {
      updateQuick((list) => removeQuestion(list, q.id));
      if (questionsDb) deleteRemoteQuestion(q.norm);
    },
    [questionsDb, updateQuick]
  );

  const finishListening = useCallback(async () => {
    stopSilenceWatch();
    const capture = captureRef.current;
    if (!capture) return;
    captureRef.current = null;
    updatePhase("processing");
    const { wav, hadSpeech } = capture.stop();

    // Si el reconocimiento ya cerró la frase y no hay texto provisorio
    // pendiente, se manda ya mismo: esperar su onend solo sumaba hasta
    // 1,5 s antes de la primera palabra. Solo si quedó algo provisorio se le
    // da un momento corto para que lo confirme.
    const transcriber = transcriberRef.current;
    transcriberRef.current = null;
    let finalText = liveFinalRef.current.trim();
    const interimPending = !!liveInterimRef.current.trim();
    if (transcriber && transcriberEnd.current) {
      transcriber.stop();
      if (!finalText || interimPending) {
        const settled = await Promise.race([transcriberEnd.current.promise, new Promise<null>((r) => setTimeout(() => r(null), 700))]);
        if (typeof settled === "string" && settled.trim()) finalText = settled.trim();
      }
      transcriberEnd.current = null;
    }
    const text = finalText || liveInterimRef.current.trim();
    if (text) {
      await send({ message: text });
      return;
    }
    if (hadSpeech && wav.size > 44) {
      const data = await blobToBase64(wav);
      await send({ audio: { mimeType: "audio/wav", data } });
      return;
    }
    updatePhase("idle");
    setLiveFinal("");
    setLiveInterim("");
    setHint("No escuché nada. Tocá el micrófono y hablá.");
  }, [send, updatePhase]);

  const startListening = useCallback(async () => {
    setError(null);
    setHint(null);
    if (speakerRef.current) {
      speakerRef.current.cancel();
      speakerRef.current = null;
    }
    abortRef.current?.abort();
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Este navegador no permite usar el micrófono. Probá con Chrome o Safari, o escribí tu consulta abajo.");
      return;
    }
    let capture: MicCapture;
    try {
      capture = await startMicCapture();
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      setError(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Necesito permiso para usar el micrófono. Habilitalo en el navegador y volvé a tocar el botón."
          : "No pude abrir el micrófono. Revisá que ningún otro programa lo esté usando."
      );
      return;
    }
    captureRef.current = capture;
    liveFinalRef.current = "";
    liveInterimRef.current = "";
    setLiveFinal("");
    setLiveInterim("");
    updatePhase("listening");

    if (speechRecognitionSupported()) {
      let resolve: (t: string) => void = () => {};
      const promise = new Promise<string>((r) => (resolve = r));
      transcriberEnd.current = { promise, resolve };
      transcriberRef.current = startLiveTranscriber({
        lang: "es-AR",
        onUpdate: (f, i) => {
          if (f !== liveFinalRef.current || i !== liveInterimRef.current) transcriptChangedAt.current = Date.now();
          liveFinalRef.current = f;
          liveInterimRef.current = i;
          setLiveFinal(f);
          setLiveInterim(i);
        },
        onEnd: (f) => {
          liveFinalRef.current = f;
          transcriberEnd.current?.resolve(f);
        },
      });
    }

    const startedAt = Date.now();
    transcriptChangedAt.current = 0;
    let lastSpeechAt = 0;
    silenceTimer.current = setInterval(() => {
      const cap = captureRef.current;
      if (!cap) return stopSilenceWatch();
      const now = Date.now();
      // Habla si hay nivel en el micrófono o si el texto reconocido cambió
      // hace poco (el reconocimiento va unos cientos de ms detrás de la voz).
      const talking = cap.level() > SPEECH_LEVEL || now - transcriptChangedAt.current < TRANSCRIPT_GRACE_MS;
      if (talking) lastSpeechAt = now;
      const spoke = lastSpeechAt > 0 || !!liveFinalRef.current;
      if ((spoke && now - lastSpeechAt > SILENCE_MS) || now - startedAt > MAX_LISTEN_MS) {
        void finishListening();
      }
    }, 100);
  }, [finishListening, updatePhase]);

  const onMicTap = useCallback(() => {
    const p = phaseRef.current;
    if (p === "idle" || p === "speaking") void startListening();
    else if (p === "listening") void finishListening();
    else if (p === "processing") {
      abortRef.current?.abort();
      speakerRef.current?.cancel();
      speakerRef.current = null;
      setTurns((prev) => prev.filter((t) => !(t.role === "model" && !t.content) && !t.pending));
      updatePhase("idle");
    }
  }, [startListening, finishListening, updatePhase]);

  const onTypedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = typed.trim();
    if (!text) return;
    if (phaseRef.current === "listening") {
      stopSilenceWatch();
      transcriberRef.current?.abort();
      transcriberRef.current = null;
      captureRef.current?.stop();
      captureRef.current = null;
    }
    setTyped("");
    void send({ message: text });
  };

  const reset = () => {
    abortRef.current?.abort();
    speakerRef.current?.cancel();
    speakerRef.current = null;
    stopSilenceWatch();
    transcriberRef.current?.abort();
    transcriberRef.current = null;
    captureRef.current?.stop();
    captureRef.current = null;
    setTurns([]);
    setLiveFinal("");
    setLiveInterim("");
    setError(null);
    setHint(null);
    updatePhase("idle");
  };

  if (!authorized) {
    return (
      <div className="vpoai">
        <style>{STYLES}</style>
      </div>
    );
  }

  // Marca de agua: grande pero sin pasarse del ancho del teléfono (este
  // render solo ocurre en el cliente, con la sesión confirmada).
  const watermarkHeight = typeof window === "undefined" ? 100 : Math.max(64, Math.min(120, Math.floor(window.innerWidth * 0.2)));
  const micLabel =
    phase === "idle" ? "Tocá para hablar" : phase === "listening" ? "Te escucho… tocá para enviar" : phase === "processing" ? "Respondiendo… tocá para cancelar" : "Tocá para interrumpir";

  return (
    <div className="vpoai">
      <style>{STYLES}</style>
      <div className="vpoai-watermark" aria-hidden>
        <VpoAiLogo height={watermarkHeight} caption={null} />
      </div>
      <header className="vpoai-head">
        <VpoAiLogo height={56} />
        <button type="button" className={`vpoai-voice${voiceOn ? "" : " off"}`} onClick={toggleVoice} aria-pressed={!voiceOn} title={voiceOn ? "Silenciar la voz" : "Activar la voz"}>
          {voiceOn ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6" />
            </svg>
          )}
          {voiceOn ? "Voz" : "Silencio"}
        </button>
        {turns.length > 0 && (
          <button type="button" className="vpoai-reset" onClick={reset}>
            Nueva
          </button>
        )}
      </header>

      <div className="vpoai-feed" ref={feedRef}>
        {turns.length === 0 && phase === "idle" && (
          <div className="vpoai-welcome">
            <strong>{firstName ? `Hola, ${firstName}.` : "Hola."}</strong> Preguntame lo que necesites de la industria: releases, distribución, splits, contratos, regalías, marketing, lo que sea.
            {caps && !caps.configured && <div style={{ marginTop: 10, color: "#edbab6" }}>Falta configurar GEMINI_API_KEY en el servidor.</div>}
            {quick.length > 0 && (
              <div className="vpoai-quick" style={{ marginTop: 22 }}>
                <div className="vpoai-quick-title">Preguntas rápidas</div>
                <div className="vpoai-chips">
                  {quick.slice(0, 12).map((q) => (
                    <QuickChip key={q.id} q={q} onAsk={askQuick} onForget={forgetQuick} />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {turns.map((t) => (
          <div key={t.id} className={`vpoai-turn ${t.role}`}>
            <div className="vpoai-who">{t.role === "user" ? "Vos" : "VPO AI"}</div>
            <div className={`vpoai-bubble${t.pending ? " pending" : ""}`}>{t.content}</div>
            {t.file && <FileCard file={t.file} />}
            {t.mail && <MailCard mail={t.mail} file={t.file} enabled={!!caps?.mail} />}
            {t.role === "model" && t.savedAt && (
              <div className="vpoai-meta">
                Respuesta guardada · {formatSavedAt(t.savedAt)}
                {t.question && phase === "idle" && (
                  <button type="button" onClick={() => void send({ message: t.question! })}>
                    Actualizar
                  </button>
                )}
              </div>
            )}
            {t.role === "model" && !t.savedAt && t.ms != null && t.content && (
              <div className="vpoai-meta">{formatSeconds(t.ms)} s hasta la primera palabra</div>
            )}
            {t.sources && t.sources.length > 0 && (
              <div className="vpoai-sources">
                {t.sources.slice(0, 6).map((s) => (
                  <a key={s.uri} href={s.uri} target="_blank" rel="noreferrer" className="vpoai-source" title={s.title}>
                    {s.title}
                  </a>
                ))}
              </div>
            )}
          </div>
        ))}
        {phase === "listening" && (
          <div className={`vpoai-live${!liveFinal && !liveInterim ? " placeholder" : ""}`} aria-live="polite">
            {liveFinal || liveInterim ? (
              <>
                {liveFinal}
                {liveInterim && <span className="interim">{liveFinal ? " " : ""}{liveInterim}</span>}
              </>
            ) : speechRecognitionSupported() ? (
              "Hablá…"
            ) : (
              "Grabando… (la transcripción aparece al enviar)"
            )}
          </div>
        )}
      </div>

      <div className="vpoai-wave" aria-hidden>
        <canvas ref={canvasRef} />
      </div>
      <span className="sr-only" aria-live="polite">Estado: {PHASE_LABEL[phase]}</span>

      <div className="vpoai-controls">
        <div className={`vpoai-mic-wrap ${phase}`}>
          <span className="vpoai-ring" />
          <span className="vpoai-ring r2" />
          <button type="button" className="vpoai-mic" onClick={onMicTap} aria-label={micLabel} title={micLabel}>
            {phase === "listening" ? (
              <svg viewBox="0 0 24 24" fill="#0a0a0c" aria-hidden>
                <rect x="6" y="6" width="12" height="12" rx="3" />
              </svg>
            ) : phase === "processing" ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="#0a0a0c" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="#0a0a0c" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <rect x="9" y="3" width="6" height="11" rx="3" fill="#0a0a0c" stroke="none" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" />
              </svg>
            )}
          </button>
        </div>
        <div className={`vpoai-hint${error ? " err" : ""}`} role={error ? "alert" : undefined}>
          {error ?? hint ?? micLabel}
        </div>
        {turns.length > 0 && phase === "idle" && quick.length > 0 && (
          <div className="vpoai-quick" style={{ maxWidth: 560 }}>
            <div className="vpoai-chips row" aria-label="Preguntas rápidas">
              {quick.slice(0, 12).map((q) => (
                <QuickChip key={q.id} q={q} onAsk={askQuick} onForget={forgetQuick} />
              ))}
            </div>
          </div>
        )}
        <form className="vpoai-type" onSubmit={onTypedSubmit}>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="O escribí tu consulta…"
            maxLength={4000}
            aria-label="Escribir consulta"
          />
          <button type="submit" disabled={!typed.trim() || phase === "processing"}>
            Enviar
          </button>
        </form>
      </div>
    </div>
  );
}
