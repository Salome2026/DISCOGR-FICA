import { createPasswordResetToken } from "@/lib/db/passwordResets";
import { sendPasswordResetEmail } from "@/lib/emailAuth";

// Un solo lugar para "mandale el enlace para que cree su contraseña": lo usa
// el login (cuenta heredada de la contraseña común), "olvidé mi contraseña"
// y el botón del admin en Usuarios. Reutiliza el token de restablecimiento
// (30 min, un solo uso, solo se guarda el hash) — no hay un segundo
// mecanismo que mantener.
export async function sendPasswordSetupLink(
  email: string,
  origin: string,
  mode: "reset" | "setup" = "reset"
): Promise<{ sent: boolean; reason?: string }> {
  const token = await createPasswordResetToken(email);
  const url = `${origin}/reset-password?token=${token}`;
  return sendPasswordResetEmail(email, url, mode);
}
