// Preguntas rápidas de VPO AI en el navegador: cada pregunta que hace la
// persona se guarda (con cuántas veces la hizo y la última respuesta) y se
// muestra como chip para tocarla y tenerla al instante. Vive en
// localStorage por cuenta — sin tabla nueva en la base. Si el servidor
// tiene VPO_AI_QUESTIONS_DB prendido, la pantalla además sincroniza con
// /api/ai/questions para tener lo mismo en todos los dispositivos.

import {
  normalizeQuestion,
  sortQuestions,
  VPO_AI_MAX_SAVED_QUESTIONS,
  type SavedAnswer,
  type SavedQuestion,
} from "@/lib/vpoAiQuestions";

export type { SavedAnswer, SavedQuestion };

const KEY_PREFIX = "vpoai:questions:v1:";

function storageKey(email: string): string {
  return KEY_PREFIX + email.trim().toLowerCase();
}

export function loadQuestions(email: string): SavedQuestion[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey(email));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortQuestions(
      parsed.filter(
        (q): q is SavedQuestion =>
          q && typeof q.id === "string" && typeof q.text === "string" && typeof q.norm === "string" && typeof q.count === "number" && typeof q.lastAskedAt === "string"
      )
    );
  } catch {
    return [];
  }
}

export function saveQuestions(email: string, list: SavedQuestion[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(email), JSON.stringify(sortQuestions(list).slice(0, VPO_AI_MAX_SAVED_QUESTIONS)));
  } catch {
    // Sin espacio o modo privado: la pantalla sigue funcionando sin guardar.
  }
}

// Suma una pregunta hecha ahora. Devuelve la lista nueva (inmutable).
export function recordQuestion(list: SavedQuestion[], text: string): SavedQuestion[] {
  const clean = text.trim().slice(0, 500);
  const norm = normalizeQuestion(clean);
  if (!norm) return list;
  const now = new Date().toISOString();
  const existing = list.find((q) => q.norm === norm);
  const next = existing
    ? list.map((q) => (q.norm === norm ? { ...q, text: clean, count: q.count + 1, lastAskedAt: now } : q))
    : [...list, { id: norm, norm, text: clean, count: 1, lastAskedAt: now }];
  return sortQuestions(next).slice(0, VPO_AI_MAX_SAVED_QUESTIONS);
}

// Guarda la última respuesta completa de una pregunta, para mostrarla al
// instante la próxima vez.
export function recordAnswer(list: SavedQuestion[], text: string, answer: SavedAnswer): SavedQuestion[] {
  const norm = normalizeQuestion(text);
  if (!norm || !answer.text.trim()) return list;
  return list.map((q) => (q.norm === norm ? { ...q, answer: { ...answer, text: answer.text.slice(0, 8000) } } : q));
}

export function removeQuestion(list: SavedQuestion[], id: string): SavedQuestion[] {
  return list.filter((q) => q.id !== id);
}

export function findQuestion(list: SavedQuestion[], text: string): SavedQuestion | undefined {
  const norm = normalizeQuestion(text);
  return list.find((q) => q.norm === norm);
}

// Une lo local con lo de la base: por pregunta gana el conteo mayor y la
// respuesta más nueva.
export function mergeQuestions(local: SavedQuestion[], remote: SavedQuestion[]): SavedQuestion[] {
  const byNorm = new Map<string, SavedQuestion>();
  for (const q of [...local, ...remote]) {
    const prev = byNorm.get(q.norm);
    if (!prev) {
      byNorm.set(q.norm, q);
      continue;
    }
    const newerAnswer = [prev.answer, q.answer].filter(Boolean).sort((a, b) => (b!.at > a!.at ? 1 : -1))[0];
    byNorm.set(q.norm, {
      ...prev,
      text: q.lastAskedAt > prev.lastAskedAt ? q.text : prev.text,
      count: Math.max(prev.count, q.count),
      lastAskedAt: q.lastAskedAt > prev.lastAskedAt ? q.lastAskedAt : prev.lastAskedAt,
      answer: newerAnswer ?? undefined,
    });
  }
  return sortQuestions([...byNorm.values()]).slice(0, VPO_AI_MAX_SAVED_QUESTIONS);
}

// --- Sincronización opcional con la base (solo si el servidor la habilita) ---

export async function fetchRemoteQuestions(): Promise<SavedQuestion[] | null> {
  try {
    const res = await fetch("/api/ai/questions");
    if (!res.ok) return null;
    const d = await res.json();
    return Array.isArray(d?.questions) ? (d.questions as SavedQuestion[]) : null;
  } catch {
    return null;
  }
}

export function pushRemoteQuestion(text: string, answer?: SavedAnswer): void {
  fetch("/api/ai/questions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, answer }),
    keepalive: true,
  }).catch(() => {});
}

export function deleteRemoteQuestion(norm: string): void {
  fetch(`/api/ai/questions?norm=${encodeURIComponent(norm)}`, { method: "DELETE", keepalive: true }).catch(() => {});
}

export function formatSavedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("es-AR", { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
}
