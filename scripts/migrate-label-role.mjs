// Pasa cuentas del rol "admin" al rol nuevo "label" (gestión de sellos:
// dashboard, catálogo, acuerdos, sellos, streamings), dejando "admin" solo
// para la cuenta dueña de la plataforma. Ver docs/rol-label.md.
//
// NO correr contra producción hasta que el código con el rol "label" esté
// publicado ahí: producción no conoce ese rol y esas cuentas quedarían sin
// módulo (ROLE_HOME[label] undefined → /acceso-denegado).
//
// Uso:
//   node --env-file=.env.local scripts/migrate-label-role.mjs --dry-run email1 email2 ...
//   node --env-file=.env.local scripts/migrate-label-role.mjs email1 email2 ...
//
// Es idempotente: una cuenta que ya tiene "label" y no tiene "admin" queda
// igual. Nunca toca a salome@mawzrecords.com aunque se la pase por error.
import { sql } from "@vercel/postgres";

const OWNER = "salome@mawzrecords.com";

if (!process.env.POSTGRES_URL) {
  try {
    process.loadEnvFile(new URL("../.env.local", import.meta.url).pathname);
  } catch {
    // sin archivo: falla abajo con mensaje claro
  }
}
if (!process.env.POSTGRES_URL) {
  console.error("Falta POSTGRES_URL. Corré con --env-file=.env.local o hacé vercel env pull.");
  process.exit(1);
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const emails = [...new Set(args.filter((a) => !a.startsWith("--")).map((e) => e.trim().toLowerCase()).filter(Boolean))];
if (!emails.length) {
  console.error("Pasá al menos un email. Uso: node scripts/migrate-label-role.mjs [--dry-run] <email> [...]");
  process.exit(1);
}
if (emails.includes(OWNER)) {
  console.error(`${OWNER} es la cuenta dueña: no se migra. Sacala de la lista.`);
  process.exit(1);
}

const { rows } = await sql`SELECT email, name, roles, role FROM app_users WHERE lower(email) = ANY(${emails}) ORDER BY email`;
const found = new Set(rows.map((r) => r.email.toLowerCase()));
for (const e of emails) if (!found.has(e)) console.warn(`AVISO: ${e} no existe en app_users, se saltea.`);

for (const r of rows) {
  const roles = r.roles ?? [];
  const next = roles.includes("admin") ? [...roles.filter((x) => x !== "admin"), ...(roles.includes("label") ? [] : ["label"])] : roles;
  const changed = JSON.stringify(roles) !== JSON.stringify(next);
  console.log(`${r.email} (${r.name}): [${roles.join(", ")}] → [${next.join(", ")}]${changed ? "" : " (sin cambios)"}`);
  if (!changed || dryRun) continue;
  const lit = `{${next.map((x) => `"${x}"`).join(",")}}`;
  // La columna legacy "role" (un solo valor) se mantiene alineada con el
  // primer rol, igual que hace lib/db/users.ts al crear usuarios.
  await sql`UPDATE app_users SET roles = ${lit}::text[], role = ${next[0] ?? "invitado"} WHERE lower(email) = ${r.email.toLowerCase()}`;
}
console.log(dryRun ? "Dry run: no se cambió nada." : "Listo. Las sesiones toman el rol nuevo en el próximo request (el token se refresca contra la base en cada pedido).");
