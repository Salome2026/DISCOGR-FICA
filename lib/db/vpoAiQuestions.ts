import { sql } from "@vercel/postgres";
import {
  normalizeQuestion,
  sortQuestions,
  VPO_AI_MAX_SAVED_QUESTIONS,
  type SavedAnswer,
  type SavedQuestion,
} from "@/lib/vpoAiQuestions";

// Preguntas frecuentes de VPO AI en la base, por email de la cuenta. Es
// OPCIONAL: solo se usa cuando VPO_AI_QUESTIONS_DB está en "1"; sin eso
// ningún código llama a este módulo y la tabla no se crea (la pantalla
// guarda en el navegador). Mismo patrón "CREATE TABLE IF NOT EXISTS" al
// primer uso que el resto de lib/db — o sea que prenderlo en la preview
// crea la tabla en la base a la que apunte POSTGRES_URL de esa preview.
let ready: Promise<void> | null = null;

export function ensureVpoAiQuestionsSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS vpo_ai_questions (
          user_email TEXT NOT NULL,
          norm TEXT NOT NULL,
          text TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 1,
          last_asked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          answer_text TEXT,
          answer_sources JSONB,
          answer_at TIMESTAMPTZ,
          PRIMARY KEY (user_email, norm)
        )
      `;
    })();
  }
  return ready;
}

function rowToQuestion(r: Record<string, unknown>): SavedQuestion {
  const answer: SavedAnswer | undefined =
    typeof r.answer_text === "string" && r.answer_at
      ? {
          text: r.answer_text,
          sources: Array.isArray(r.answer_sources) ? (r.answer_sources as SavedAnswer["sources"]) : undefined,
          at: new Date(r.answer_at as string).toISOString(),
        }
      : undefined;
  return {
    id: r.norm as string,
    norm: r.norm as string,
    text: r.text as string,
    count: Number(r.count),
    lastAskedAt: new Date(r.last_asked_at as string).toISOString(),
    answer,
  };
}

export async function listVpoAiQuestions(email: string): Promise<SavedQuestion[]> {
  await ensureVpoAiQuestionsSchema();
  const { rows } = await sql`
    SELECT * FROM vpo_ai_questions WHERE user_email = ${email}
    ORDER BY count DESC, last_asked_at DESC LIMIT ${VPO_AI_MAX_SAVED_QUESTIONS}
  `;
  return sortQuestions(rows.map((r) => rowToQuestion(r as Record<string, unknown>)));
}

// Registra una pregunta (suma 1) y, si viene, su última respuesta.
export async function upsertVpoAiQuestion(email: string, text: string, answer?: SavedAnswer): Promise<void> {
  await ensureVpoAiQuestionsSchema();
  const norm = normalizeQuestion(text);
  if (!norm) return;
  const sources = answer?.sources ? JSON.stringify(answer.sources) : null;
  await sql`
    INSERT INTO vpo_ai_questions (user_email, norm, text, count, last_asked_at, answer_text, answer_sources, answer_at)
    VALUES (${email}, ${norm}, ${text.trim().slice(0, 500)}, 1, now(), ${answer?.text ?? null}, ${sources}::jsonb, ${answer ? answer.at : null})
    ON CONFLICT (user_email, norm) DO UPDATE SET
      text = EXCLUDED.text,
      count = vpo_ai_questions.count + (CASE WHEN EXCLUDED.answer_text IS NULL THEN 1 ELSE 0 END),
      last_asked_at = now(),
      answer_text = COALESCE(EXCLUDED.answer_text, vpo_ai_questions.answer_text),
      answer_sources = COALESCE(EXCLUDED.answer_sources, vpo_ai_questions.answer_sources),
      answer_at = COALESCE(EXCLUDED.answer_at, vpo_ai_questions.answer_at)
  `;
}

export async function deleteVpoAiQuestion(email: string, norm: string): Promise<void> {
  await ensureVpoAiQuestionsSchema();
  await sql`DELETE FROM vpo_ai_questions WHERE user_email = ${email} AND norm = ${norm}`;
}
