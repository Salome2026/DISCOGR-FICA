// Quién puede usar VPO AI (pantalla /ai, su API y el botón flotante).
//
// Mientras se prueba, es UNA sola cuenta, la de Salomé, identificada
// exclusivamente por el email de la sesión (la clave primaria de app_users,
// que la sesión trae en session.user.email), comparado sin distinguir
// mayúsculas. A propósito NO depende del rol: el rol "admin" lo comparte
// la card "Label" del ingreso (Label Management), y ninguna cuenta de ese
// módulo tiene que ver VPO AI. Cualquier otra cuenta, con cualquier rol o
// permiso, no ve el botón, y /ai y /api/ai/* le responden 404 como si no
// existieran — también en los previews de Vercel.
//
// Cuando se decida en qué módulos se publica, el cambio es acá: sumar
// emails a la lista o reemplazar el chequeo por uno de roles/permisos.
//
// El botón flotante y los links se muestran en todas las pantallas, pero
// solo a esta cuenta: como el gate es por email, en ningún otro módulo ni
// cuenta aparece nada. No se restringe por ruta a propósito: la cuenta
// entra por la card "Label" al /dashboard, y ahí tiene que encontrarlo.
//
// Sin imports de servidor a propósito: lo usan tanto las rutas de API como
// los componentes cliente (página, launcher, dashboard, Usuarios y permisos).
const ALLOWED_EMAILS = new Set(["salome@mawzrecords.com"]);

// Nombre de pila para el saludo, las respuestas y la voz. El registro de
// la cuenta puede tener el nombre sin tilde ("Salome"); Salomé pidió que se
// escriba y se pronuncie bien, así que acá se corrige la forma conocida sin
// tocar la base. Devuelve null si no hay nombre.
const FIRST_NAME_FIXES: Record<string, string> = { salome: "Salomé" };

export function vpoAiFirstName(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0] || "";
  if (!first) return null;
  const key = first.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return FIRST_NAME_FIXES[key] ?? first;
}

export function canUseVpoAi(user: { email?: string | null } | null | undefined): boolean {
  if (!user?.email) return false;
  return ALLOWED_EMAILS.has(user.email.trim().toLowerCase());
}
