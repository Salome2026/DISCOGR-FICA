// Preguntas frecuentes de VPO AI: lo que se guarda por cada pregunta que
// hace la persona habilitada, para mostrarlas como "preguntas rápidas" y
// responderlas al instante desde la última respuesta guardada. La forma es
// la misma en el navegador (localStorage, ver app/ai/questions.ts) y en la
// base (lib/db/vpoAiQuestions.ts, opcional detrás de VPO_AI_QUESTIONS_DB).

export type SavedAnswer = {
  text: string;
  sources?: { title: string; uri: string }[];
  at: string; // ISO
};

export type SavedQuestion = {
  id: string; // = norm, estable entre dispositivos
  text: string; // última forma en que se hizo la pregunta
  norm: string;
  count: number;
  lastAskedAt: string; // ISO
  answer?: SavedAnswer;
};

export const VPO_AI_MAX_SAVED_QUESTIONS = 40;

// Clave de agrupación: misma pregunta dicha con mayúsculas, tildes o signos
// distintos cuenta como una sola.
export function normalizeQuestion(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export function sortQuestions(list: SavedQuestion[]): SavedQuestion[] {
  return [...list].sort((a, b) => b.count - a.count || b.lastAskedAt.localeCompare(a.lastAskedAt));
}

export function vpoAiQuestionsDbEnabled(): boolean {
  const v = (process.env.VPO_AI_QUESTIONS_DB || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}
