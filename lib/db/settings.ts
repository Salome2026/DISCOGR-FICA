import { sql } from "@vercel/postgres";

let ready: Promise<void> | null = null;

export function ensureSettingsSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT
        )
      `;
    })();
  }
  return ready;
}

// La "contraseña común" (clave shared_password_hash) fue dada de baja en la
// corrección de seguridad de 2026-12: ya no se lee ni se escribe. Si la fila
// sigue en app_settings es inerte; se puede borrar a mano cuando se quiera.
