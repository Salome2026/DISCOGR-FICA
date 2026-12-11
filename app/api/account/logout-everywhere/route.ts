import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { forceLogout } from "@/lib/db/users";

// "Cerrar sesión en todos mis dispositivos": sube session_version (lo que
// invalida cada JWT web emitido hasta ahora, incluido el de este pedido) y
// revoca los dispositivos de confianza de 2FA. Es la misma primitiva que
// usa el admin en Usuarios → "Cerrar sesiones"; acá la persona la ejecuta
// sobre su propia cuenta. El cliente llama a signOut() después.
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user?.email) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  await forceLogout(user.email, user.email);
  return NextResponse.json({ ok: true });
}
