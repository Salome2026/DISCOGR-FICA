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
// Sin imports de servidor a propósito: lo usan tanto las rutas de API como
// los componentes cliente (página, launcher, Usuarios y permisos).
const ALLOWED_EMAILS = new Set(["salome@mawzrecords.com"]);

export function canUseVpoAi(user: { email?: string | null } | null | undefined): boolean {
  if (!user?.email) return false;
  return ALLOWED_EMAILS.has(user.email.trim().toLowerCase());
}

// Rutas del área de administración (Usuarios y permisos, Artistas): el
// botón flotante "VPO AI" solo aparece ahí. No en /dashboard ni en el
// resto de las pantallas de Label, ni en ningún otro módulo.
const ADMIN_AREA_PREFIXES = ["/admin"];

export function isAdminAreaPath(pathname: string): boolean {
  return ADMIN_AREA_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
