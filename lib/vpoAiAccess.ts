// Quién puede usar VPO AI (pantalla /ai, su API y el botón flotante).
//
// Mientras se prueba, es UNA sola cuenta: la de admin de Salomé, identificada
// por el email de la sesión (la clave primaria de app_users, que la sesión
// trae en session.user.email) y, además, por el rol "admin". Cualquier otra
// cuenta, con cualquier rol, no ve el botón, y /ai y /api/ai/* le responden
// 404 como si no existieran — también en los previews de Vercel.
//
// Cuando se decida en qué módulos se publica, el cambio es acá: sumar
// emails a la lista o reemplazar el chequeo por uno de roles/permisos.
//
// Sin imports de servidor a propósito: lo usan tanto las rutas de API como
// los componentes cliente (página, launcher, dashboard).
const ALLOWED_EMAILS = new Set(["salome@mawzrecords.com"]);

export function canUseVpoAi(user: { email?: string | null; roles?: string[] | null } | null | undefined): boolean {
  if (!user?.email) return false;
  if (!ALLOWED_EMAILS.has(user.email.trim().toLowerCase())) return false;
  return !!user.roles?.includes("admin");
}

// Rutas del módulo de admin (Centro de control y lo que cuelga de él): el
// botón flotante "VPO AI" solo aparece ahí, no en los demás módulos.
const ADMIN_MODULE_PREFIXES = [
  "/dashboard",
  "/admin",
  "/catalogo",
  "/catalogo-distribuido",
  "/nuevo",
  "/sellos",
  "/streamings",
  "/fonogramas",
  "/releases",
  "/artistas",
  "/cuenta",
  "/panel/playlists",
];

export function isAdminModulePath(pathname: string): boolean {
  return ADMIN_MODULE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
