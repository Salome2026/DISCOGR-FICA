# Auditoría técnica de la plataforma VPO CORP — Diciembre 2026

**Master Plan 2027 · punto 14 · Auditoría previa a cualquier modificación**

| | |
|---|---|
| Repositorio | `salome2026/discogr-fica` · rama de trabajo `claude/practical-thompson-602cah` (sin tocar `main`, sin deploys) |
| Commit auditado | `c779b01` (2026-12-11) · 50 commits desde 2026-09-03 |
| Fecha | 11 de diciembre de 2026 |
| Alcance | Web (Next.js), API, base de datos, app móvil (Expo), paquete compartido, scripts, integraciones, automatizaciones, seguridad, rendimiento, diseño y UX |
| Principio rector | **Conservar todo lo que ya funciona.** Nada de lo que se describe acá se modificó en la auditoría; el único archivo nuevo fue este informe. (Actualización: los hallazgos críticos y altos de seguridad se corrigieron después, ver §5.1 y `docs/seguridad-2026-12.md`.) |

---

## 0. Resumen ejecutivo

VPO CORP es una plataforma interna madura en funcionalidad: **14 módulos**, **98 pantallas**, **233 endpoints de API**, **79 tablas** en Postgres, una app móvil Expo con 36 pantallas, y 10 puntos de uso de IA (Gemini). En tres meses se construyó mucho y la mayoría funciona. El costo de esa velocidad es una deuda estructural concentrada en cinco frentes:

1. **Seguridad**: dos endpoints sin autenticación (`/api/releases` permite leer y **crear** registros en Notion sin sesión; `/api/ranking` expone oyentes mensuales del roster), la función de "contraseña común" compartida entre cuentas, tokens de enlaces públicos generados con `Math.random()`, crons que quedan abiertos si falta `CRON_SECRET`, Next.js 16.2.12 con 2 CVE críticos (RCE en el optimizador de imágenes) y ausencia total de cabeceras de seguridad, validación de entrada, rate limiting y CSP.
2. **Rendimiento estructural**: toda la app es *client-side* (150 de 160 componentes son `"use client"`); cada pantalla carga un cascarón, luego pide la sesión dos veces, y recién después dispara entre 3 y 11 llamadas a la API en cascada. En red lenta (4G) la interfaz "aparece" en 0,25 s pero el contenido real llega entre 1,0 y 1,3 s después; la landing pesa 1,5 MB (1,17 MB es el logo PNG crudo cargado por CSS `mask-image`). La verificación de sesión hace **un `SELECT * FROM app_users` por cada request** (789 de 1.838 consultas medidas, 43 %). El esquema se "auto-migra" con 254 sentencias DDL en cada arranque en frío.
3. **Duplicación**: 21 copias de la función `sessionUser`, 8 *shells* de módulo distintos, 56 archivos con `<style>` inline y 14 bloques `*_STYLES` propios, 65 colores hex distintos y 25 tamaños de fuente distintos, 20 páginas y 9 módulos de BD del módulo OP que son copias casi literales entre sí, tres fuentes de verdad para el catálogo y dos tablas para asignaciones PM↔artista.
4. **Calidad de ingeniería**: 0 tests, 0 CI, 0 esquema de validación (`zod` o similar), 65 errores de lint, 26 vulnerabilidades en `npm audit`, 23 diálogos nativos `alert()/confirm()`, 83 "Cargando..." sin skeletons, CLS de hasta 0,23 en Management, dos páginas con desbordamiento horizontal en móvil (PM 702 px, A&R 962 px sobre viewport de 390 px).
5. **Integraciones frágiles**: Google Sheets y Google Drive se leen por *scraping* de documentos públicos "cualquiera con el enlace"; se usa el servidor demo público de OSRM y Nominatim sin acuerdo de uso; los destinatarios de los mails de lanzamiento están hardcodeados; el sync de DocuSign clasifica contratos con IA y los archiva **sin revisión humana** por diseño.

**Lo bueno, que se conserva**: el modelo de roles y permisos centralizado (`packages/shared/permissions.ts`), el bloqueo por intentos de login + 2FA TOTP con dispositivos de confianza, el log de auditoría con `before/after`, los uploads por token con validación de tipo/tamaño, el proxy de archivos privados con verificación por fila, la base de *design tokens* en `globals.css` espejada en `packages/shared/theme.ts`, la auto-actualización por `deploymentId`, los timeouts a Gemini, y una documentación en comentarios de código excepcionalmente buena.

**Las tres mejoras de mayor impacto** (detalle en §14): (1) cerrar los huecos de seguridad y actualizar Next.js, (2) un `proxy.ts` + sesión en JWT sin consulta a BD + cache de sesión en cliente para eliminar la cascada, y (3) migraciones versionadas en lugar de `ensure*Schema()` en caliente.

---

## 1. Método y entorno de medición

| Qué | Cómo |
|---|---|
| Lectura de código | Inventario completo de `app/`, `lib/`, `packages/shared`, `apps/mobile`, `scripts/`, `data/` (531 archivos TS/TSX, 60.502 líneas web + 6.494 móvil). |
| Compilación | `tsc --noEmit` (OK, 0 errores), `eslint .` (65 errores / 52 warnings), `next build` (OK, 29 s, Turbopack, 199 rutas estáticas pre-renderizadas). |
| Dependencias | `npm audit` (26 vulnerabilidades: 2 críticas, 17 altas, 7 moderadas), `npm outdated`. |
| Base de datos | Postgres 16 local + emulador del protocolo HTTP de Neon para que `@vercel/postgres` funcione sin tocar código. Base vacía + un admin de auditoría. **Las tablas se crearon solas al navegar**, lo que permitió medir el costo real del auto-esquema (1.838 sentencias SQL registradas con tiempos). |
| Rendimiento | `next start` en modo producción + Playwright (Chromium): 25 pantallas × 3 corridas sin límite de red, 8 pantallas clave × 2 corridas con **Slow 4G** (1,6 Mbps, 150 ms RTT, CPU ×4). Métricas: TTFB, FCP, LCP, última respuesta de API, red en reposo, JS transferido, CLS, long tasks. Lighthouse 12 (preset desktop) en 5 pantallas. iPhone 13 emulado para responsive y tamaño de áreas táctiles. |
| Limitaciones | Sin acceso a Vercel ni a producción: no se midieron arranques en frío reales de funciones serverless ni latencia a Neon (se estiman a partir del conteo de sentencias). Base de datos vacía: los tiempos de API son el **mínimo posible**; con datos reales serán mayores. Sin claves de Notion, Chartmetric, Gemini, DocuSign, Spotify ni Resend: las integraciones se auditaron por código, no en vivo. |

---

## 2. Arquitectura y stack

```
Browser / Expo app
   │  cookie NextAuth (web) · Bearer JWT (móvil, lib/session.ts)
   ▼
Next.js 16.2.12 (App Router, React 19.2, Tailwind 4) en Vercel
   ├─ 98 páginas, 150/160 componentes "use client", sin middleware/proxy.ts
   ├─ 233 route handlers (app/api/**), 3 crons (vercel.json)
   ├─ lib/db/*.ts  → @vercel/postgres (Neon HTTP) · ensure*Schema() en caliente
   ├─ lib/*.ts     → Gemini, Chartmetric, Spotify, DocuSign, Notion, Resend,
   │                 Gmail/nodemailer, Nominatim, OSRM, Google Sheets/Drive (scraping)
   └─ @vercel/blob (privado) · @react-pdf (PDFs) · sharp (imágenes)
packages/shared  → permisos, sellos, theme, tipos y clientes API compartidos con móvil
apps/mobile      → Expo SDK 54 · expo-router · 36 pantallas · apunta a https://www.vpocorp.com
data/*.json      → 1,1 MB de snapshots estáticos (parte se envía al navegador)
```

**Observaciones de arquitectura**

- **No hay capa de servidor para páginas**: todo se protege en el cliente (`RequireRole`/`RequirePermission`) y en cada handler. Los HTML de páginas privadas son públicos (cascarón sin datos), y cada pantalla paga la secuencia *HTML → JS → `/api/auth/session` (×2) → datos*.
- **No hay `proxy.ts`/middleware**: no se puede redirigir a `/` sin JS, ni añadir cabeceras de seguridad globales.
- **Esquema definido en código** (`ensure*Schema()` con `CREATE TABLE IF NOT EXISTS` + `ALTER TABLE ADD COLUMN IF NOT EXISTS`): 41 funciones `ensure*`, 254 sentencias DDL, memoizadas por instancia (`let ready`). En serverless cada instancia nueva las vuelve a ejecutar. No existe historial de migraciones ni forma de hacer *rollback*.
- **Acoplamiento silencioso entre módulos**: cinco archivos consultan tablas de otro módulo sin invocar su `ensure*` (ver §7, A-6). En la medición esto produjo 17 errores `relation does not exist`.
- **Monorepo informal**: `packages/shared` es TypeScript crudo (`transpilePackages`), `apps/mobile` tiene `package-lock.json` propio y está excluido de `tsconfig`. No hay `turbo`/`nx`, ni un `lint`/`build` que cubra ambos.
- **Sin tests, sin CI, sin `.github/`**. El único guardián es el *build* de Vercel.

---

## 3. Inventario de módulos

Leyenda: **Ya existe** (completo y operativo) · **Existe, necesita mejoras** (operativo con huecos, deuda o riesgos) · **Pendiente** (placeholder o inexistente).

| Módulo | Rol | Páginas | API | Estado | Observaciones |
|---|---|---|---|---|---|
| Landing + login | todos | 1 | 6 (`auth/*`) | **Existe, necesita mejoras** | Hero animado de 140 dvh antes del login; 1,17 MB de PNG por CSS `mask-image`; 2FA + dispositivo de confianza OK; recuperación por Resend OK. `/acceso-denegado` se referencia desde `homeFor()` y `page.tsx` pero **no existe** (404). |
| Dashboard (Label Management) | admin | 1 + catálogo, sellos, streamings, artistas, fonogramas | 10 | **Existe, necesita mejoras** | Depende de Notion para "acuerdos" (banner rojo si falta); tarjeta "Asistente — Próximamente" es placeholder; ranking depende de Chartmetric; hace 8 llamadas a la API al abrir; combina 3 fuentes de catálogo con dedup en memoria. |
| Admin (usuarios, artistas) | admin | 2 | 5 | **Existe, necesita mejoras** | Completo (roles múltiples, overrides, forzar logout, reset). "Accesos rápidos" con **contraseña común compartida** es un riesgo (§6). |
| Project Manager | project_manager | 10 | 42 | **Ya existe** | Módulo más grande y más activo (53 commits en API, 45 en UI). Fonograma single/EP/álbum, split editorial, release legal, plan anual con versiones/revisiones/PDF, workspace por artista, reuniones, estudios. `NuevoLanzamientoForm.tsx` tiene 1.875 líneas. Importa `por_compania.json` (276 KB) al bundle del cliente. |
| Legal | legal | 9 | 17 | **Ya existe** | Contratos, releases firmados, releases externos, pendientes a PMs, importación DocuSign + cron horario con clasificación por IA **sin revisión humana**. 92/94 contratos son links a Drive, no blobs. |
| Publishing / Editorial | editorial | 7 | 8 | **Ya existe** | Splits, artistas, DD.JJ., pendientes a PMs, histórico. |
| Management | management | 7 | 18 + 5 reuniones | **Ya existe** | Roster, orden, asignaciones PM y CM, estudios, reuniones con feed `.ics` por token. CLS 0,23 y 130 elementos táctiles en móvil; usa `pm_roster_assignments` mientras `users.ts` mantiene `pm_artist_assignments` (dos tablas para lo mismo). |
| Booking | booking | 1 (+ componentes) | 8 | **Existe, necesita mejoras** | Calendario, contactos, mapa Leaflet, sync desde Google Sheet por CSV público con alias de nombres hardcodeados. Mapa carga tiles de OSM sin atribución de uso comercial. |
| Tour Manager | tourmanager | 3 + hoja pública | 11 | **Ya existe** | Hojas de ruta, genéricas, duplicar, PDF con mapa estático (sharp), compartir por token público. Token generado con `Math.random()`. 48 `ALTER TABLE` acumulados en la tabla. |
| A&R (con IA) | ar | 9 | 27 | **Existe, necesita mejoras** | El módulo más ambicioso: oportunidades, alertas con umbrales, tendencias, scouting, perfil creativo, chat con persona, resumen de mercado, cron diario. Tres libs consultan `ar_opportunities` sin asegurar el esquema. Barra de 9 botones desborda en móvil (962 px). Widget flotante aparece para todo usuario con `editar_ar` en todas las pantallas y pide `/api/ar/agent-status` en cada carga. |
| Community Manager | community_manager | 8 | 14 | **Ya existe** | Cuentas, contenidos, lanzamientos, métricas, sugerencias por IA, pedidos de material a PMs. |
| OP (Operaciones) | op | 20 | 28 | **Existe, necesita mejoras** | Migración completa de la planilla "Fonogramas MAWZ & INDYANA" (9 tablas, CSV en `data/op/`, seed idempotente). Funciona, pero las 20 páginas, 28 rutas y 9 módulos de BD son **copias casi idénticas** (diff entre dos de ellas: 16 líneas sobre 105). Es una cuarta copia del catálogo. |
| Playlists / Marketing | marketing, pm | 2 | 4 + 2 Spotify | **Existe, necesita mejoras** | Ingesta de playlists desde Drive por scraping → búsqueda en Spotify → creación. `maxDuration = 300`. `/panel/marketing` solo redirige. |
| Rizzvor (proyectos A&R de sello) | pm | 1 + panel en sello | 12 | **Ya existe** | Proyectos, canciones, archivos, checklist, comentarios, historial, conversión a lanzamiento. |
| Cuenta (2FA, contraseña, foto) | todos | 1 | 4 | **Ya existe** | Enrolamiento TOTP con códigos de respaldo bcrypt. |
| Distribución | distribucion | 1 | 0 | **Pendiente** | `PanelPlaceholder`: "este panel todavía no tiene funcionalidad propia". |
| Invitado | invitado | 1 | 0 | **Pendiente** | `PanelPlaceholder`. |
| Artista / Representante | artista | 1 | comparte PM | **Existe, necesita mejoras** | Solo muestra el formulario de nuevo lanzamiento filtrado por artistas asignados. `fetch` dentro del render (sin `useEffect`). |
| Seguimiento de proyectos | — | 0 | 0 | **Pendiente** | Fue construido (commit `8ff602a`) y retirado (`ae95e62`, "va como página aparte"). Quedan 10 commits de `api/seguimiento` en el historial sin código vivo. |
| Acuerdos (Notion) | admin | `/nuevo`, `/releases` | 2 | **Existe, necesita mejoras** | Legado de la primera versión. `/releases` redirige a un streaming. `/api/releases` **sin autenticación** (§6). |
| App móvil (Expo) | — | 36 | — | **Existe, necesita mejoras** | Cubre admin, booking, catálogo, dashboard, legal, management, playlists, PM, publishing, sellos, streamings, tour manager. No cubre A&R, CM, OP, cuenta/2FA. 61 de 233 rutas todavía no aceptan Bearer. README es la plantilla de Expo. SDK 54 fijado a propósito (Expo Go). |
| Crons | — | — | 3 | **Existe, necesita mejoras** | `sync-listeners` (diario), `sync-docusign` (horario), `ar-scan` (diario). Sin `maxDuration` en `sync-listeners` (itera el roster de forma secuencial, 2 llamadas externas por artista). Abiertos al público si `CRON_SECRET` no está definido. |

---

## 4. Base de datos

| Métrica | Valor |
|---|---|
| Tablas | 79 (`CREATE TABLE IF NOT EXISTS` en 56 módulos de `lib/db/`) |
| Índices | 103 (91 normales + 12 únicos) |
| Sentencias DDL en arranque en frío | 254 en código (239 ejecutadas en la medición: 361 ms en local, ~1,5 ms cada una; en Neon cada una es un *round-trip* HTTP de 20–80 ms → **0,5 a 4 s por módulo en frío**) |
| `ALTER TABLE ... ADD COLUMN` acumulados | tourManager 48 · releases 20 · booking 11 · users 10 · otros 40 |
| `SELECT *` | 170 ocurrencias |
| Consultas con `await` dentro de `for` (N+1 potencial) | 16 en `lib/db/` |
| `schema.sql` | Solo cubre 2 tablas (listeners); el resto vive en TS |
| Seeds | 4 scripts que duplican a mano el DDL de `lib/db` ("si agregás columnas allá, replicalas acá") |

**Hallazgos**

- **D-1 · Esquema sin versionar.** No hay tabla de migraciones ni historial. Un `ALTER` fallido a mitad de camino deja un estado indeterminado; `UPDATE app_users SET roles = ARRAY[role]` corre en cada arranque.
- **D-2 · Tres (cuatro) fuentes de verdad del catálogo**: `catalog_tracks` (PM + seed de `tracks.json`), `sheet_fonogramas` (scraping de la planilla), `op_ogs` (módulo OP) y los JSON estáticos en `data/`. El dashboard deduplica en memoria por ISRC y por nombre normalizado (`dashboard-tracks`, "inflaba el total en ~965 fonogramas").
- **D-3 · Dos tablas de asignación PM↔artista**: `pm_artist_assignments` (en `users.ts`, por nombre) y `pm_roster_assignments` (en `pmArtistAssignments.ts`, por id). Legal/Editorial/CM leen una, Management administra la otra.
- **D-4 · Rosters hardcodeados en tres lugares** (`packages/shared/sellos.ts`, `lib/roster.ts`, alias en `bookingSheetSync.ts`) además de la tabla `artists`. Agregar un artista a un sello exige un deploy.
- **D-5 · Sin claves foráneas entre módulos**: releases, splits, releases legales y lanzamientos CM se unen por `lower(track_name) = lower(fonograma_nombre)` y por nombre de artista con `ILIKE`.
- **D-6 · `user_activity_log` es a la vez log de usuarios y auditoría general** (27 call sites). Funciona, pero sin retención ni índice por fecha.
- **D-7 · Módulo OP**: 9 tablas con el mismo *shape* y 9 módulos TS casi idénticos (diff `opRemix.ts` vs `opTemp.ts`: 57 líneas sobre ~115). Un cambio de esquema se replica 9 veces.
- **D-8 · Consultas sin paginación**: `listAllReleases`, `artists ORDER BY name`, `legal_contracts`, `sheet_fonogramas` completo, `cm_accounts`… se cargan enteros y se filtran en el cliente.

---

## 5. Seguridad y permisos

**Lo que está bien** (y se conserva): bcrypt cost 10; bloqueo tras intentos fallidos con alerta por mail al cruzar el umbral; TOTP con ventana 1 y códigos de respaldo hasheados; cookie de dispositivo de confianza `httpOnly/secure/sameSite=lax` con hash en BD; tokens de reset de 32 bytes hasheados y de un solo uso; `session_version` para invalidar sesiones; `/forgot-password` sin enumeración de cuentas; uploads con token de cliente, tipo y tamaño acotados; proxy de blobs privados que verifica que la URL pertenezca a una fila del módulo; permisos centralizados y asimétricos entre módulos; feed `.ics` por token opaco de 24 bytes; JWT móvil firmado con HS256 y 7 días; OAuth de Spotify con `state`.

**Hallazgos por severidad** (consolidados en §7):

| ID | Sev. | Hallazgo | Dónde |
|---|---|---|---|
| S-1 | **Crítica** | `/api/releases` **sin autenticación**: `GET` lista todos los acuerdos de Notion y `POST` crea páginas en la base de Notion de la empresa desde internet. | `app/api/releases/route.ts` |
| S-2 | **Crítica** | Next.js 16.2.12 tiene 2 CVE críticos (RCE no autenticado en el optimizador de imágenes con AVIF; RCE en Windows) y `sharp`/`postcss` con CVE altos. Fix: `next@16.5.1`. | `package.json`, `npm audit` |
| S-3 | **Alta** | **Contraseña común compartida** (`uses_shared_password` + `app_settings.shared_password_hash`): N cuentas con la misma credencial, sin 2FA obligatoria, rotación manual. Un filtrado compromete a todas. | `lib/db/users.ts`, `app/api/admin/shared-password`, `quick-add` |
| S-4 | **Alta** | `/api/ranking` sin autenticación expone oyentes mensuales, seguidores y ranking de todo el roster. | `app/api/ranking/route.ts` |
| S-5 | **Alta** | Crons protegidos solo si `CRON_SECRET` existe (`if (process.env.CRON_SECRET && ...)`). Si falta la variable, cualquiera dispara `ar-scan` (consume Gemini y Chartmetric) y `sync-docusign`. | `app/api/cron/*` |
| S-6 | **Alta** | Sin cabeceras de seguridad: no hay CSP, HSTS, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`. `next.config.ts` no define `headers()` y no hay `proxy.ts`. | `next.config.ts` |
| S-7 | **Media** | Token público de hoja de ruta generado con `Date.now()` + `Math.random()` (no criptográfico, ~80 bits efectivos con sesgo). Debería ser `crypto.randomBytes(32)`. | `lib/db/tourManager.ts:497` |
| S-8 | **Media** | Sin validación de esquema en ninguna de las 233 rutas (0 usos de `zod`/`valibot`): los `body.*` se castean a mano. Sin rate limiting fuera del login (p. ej. `forgot-password` puede disparar mails ilimitados; endpoints de IA sin cuota por usuario). | global |
| S-9 | **Media** | Las páginas privadas no se protegen en servidor: el HTML del cascarón y los nombres de rutas son públicos; la redirección a `/` ocurre en cliente tras cargar JS. | `RequireRole`, ausencia de `proxy.ts` |
| S-10 | **Media** | Planillas y carpetas de Google compartidas como "cualquiera con el enlace" (agenda de booking, fonogramas, playlists) para poder *scrapearlas*: datos operativos expuestos a quien tenga el ID (que está en el código fuente). | `lib/bookingSheetSync.ts`, `lib/fonogramasSheetSync.ts`, `lib/googleDriveScrape.ts` |
| S-11 | **Media** | Sincronización DocuSign → Legal totalmente automática: Gemini decide artista/tipo y crea registros legales reales sin cola de revisión. Un error de lectura archiva un contrato bajo el artista equivocado. | `lib/legalDocusignSync.ts` |
| S-12 | **Media** | Secretos y datos personales en el código: destinatarios de notificaciones y alertas hardcodeados (`NOTIFY_TO`, `SECURITY_ALERT_TO`), correo de contacto en `User-Agent` a Nominatim, IDs de planillas. | `lib/email.ts`, `lib/emailAuth.ts`, `lib/geocoding.ts` |
| S-13 | **Baja** | `next-auth@5.0.0-beta.32` (beta) con `@auth/core` vulnerable vía `nodemailer`; `nodemailer@8` con SSRF/lectura de archivos (fix mayor `10.6.6`). | `package.json` |
| S-14 | **Baja** | Uploads: cualquier rol autenticado (incluido `invitado` sin permisos) puede generar tokens de subida en `/api/pm/upload` (solo verifica `roles.length > 0`). | `app/api/pm/upload/route.ts` |
| S-15 | **Baja** | 2FA ya no es obligatoria para admin (`TotpEnforcer` inerte desde 2026-08-26 por un bug de cookie). Documentado, pero el riesgo sigue. | `app/components/TotpEnforcer.tsx` |

---

### 5.1 Actualización 2026-12-11: hallazgos corregidos

Los hallazgos **S-1, S-2, S-3, S-4, S-5, S-6 y S-7** están corregidos en la misma rama (`claude/practical-thompson-602cah`), sin merge ni deploy. Detalle de cambios, pruebas (46/46 comprobaciones de `scripts/security-smoke.mjs`) y checklist previo al despliegue en **`docs/seguridad-2026-12.md`**. Quedan abiertos S-8 a S-15.

## 6. Rendimiento medido

### 6.1 Objetivos y veredicto

| Objetivo (Master Plan) | Métrica usada | Resultado | Veredicto |
|---|---|---|---|
| Respuesta de la interfaz < 200 ms | Latencia de cada endpoint de API, en local con base vacía | 3–73 ms (TTFB de página 3–13 ms) | **Cumple en local** — pero no es representativo: en Vercel + Neon hay que sumar ~150–300 ms de red/BD por request y el *cold start* de hasta 4 s por `ensure*Schema` |
| Respuesta de la interfaz < 200 ms | Tiempo hasta que una pantalla muestra **datos reales** (última API) tras navegar, Slow 4G | 627–1.307 ms | **No cumple**: cascada sesión→datos de 3–11 requests en serie |
| Carga principal < 2,5 s | LCP landing (Slow 4G) | 1,75 s (pero red en reposo recién a 8,2 s por 1,5 MB) | **Cumple LCP, no cumple peso** |
| Carga principal < 2,5 s | LCP pantallas internas (Slow 4G) | 0,22–0,34 s **del cascarón "Cargando…"**; contenido real a 1,0–1,3 s | **Cumple**, con la salvedad de que LCP mide el placeholder |
| Estabilidad visual | CLS | Legal 0,145 · Booking 0,142 · Management 0,233 · CM 0,103 (umbral "bueno" ≤ 0,1) | **No cumple** en 4 módulos |
| Peso JS por pantalla | gzip transferido | 33–207 KB (landing 207, PM 125, OP 80, Legal 78) | Aceptable; PM arrastra 276 KB de JSON estático al bundle |

### 6.2 Local (sin límite de red, base vacía, mediana de 3 corridas, ms)

| Pantalla | TTFB | FCP | Última API | Red en reposo | JS (archivos) | APIs al abrir |
|---|---|---|---|---|---|---|
| `/` landing | 3 | 320 | 372 | 882 | 10 | 2 |
| `/dashboard` | 3 | 48 | 190 | 799 | 18 | 8 |
| `/pm` | 3 | 44 | 151 | 706 | 17 | 7 |
| `/pm/artistas` | 3 | 44 | 114 | 626 | 11 | 10 |
| `/panel/legal` | 4 | 52 | 122 | 674 | 17 | 5 |
| `/panel/management` | 3 | 48 | 145 | 863 | 15 | 10 |
| `/panel/booking` | 3 | 52 | 131 | 863 | 13 | 11 |
| `/panel/ar` | 3 | 44 | 82 | 632 | 16 | 6 |
| `/panel/cm` | 3 | 40 | 102 | 633 | 13 | 9 |
| `/panel/op` | 6 | 44 | 70 | 708 | 20 | 3 |
| `/sellos/MAWZ Records` | 13 | 232 | 226 | 731 | 14 | 3 |
| Resto (14 pantallas) | 3–8 | 28–76 | 56–116 | 559–636 | 9–14 | 3–6 |

### 6.3 Slow 4G + CPU ×4 (mediana de 2 corridas, ms)

| Pantalla | TTFB | FCP | LCP | Última API | Red en reposo | JS gz | Total | Long tasks | CLS |
|---|---|---|---|---|---|---|---|---|---|
| `/` | 152 | 912 | **1.752** | 2.820 | **8.166** | 207 KB | **1.494 KB** (1.223 KB imagen) | 2 | 0 |
| `/dashboard` | 151 | 336 | 336 | 1.181 | 3.095 | 56 KB | 83 KB | 3 | 0,009 |
| `/pm` | 151 | 256 | 256 | 1.015 | 2.677 | 125 KB | 149 KB | 0 | 0,003 |
| `/panel/legal` | 151 | 260 | 260 | 1.091 | 2.583 | 78 KB | 100 KB | 1 | **0,146** |
| `/panel/management` | 151 | 268 | 268 | 1.093 | 4.051 | 49 KB | 114 KB | 1 | **0,200** |
| `/panel/ar` | 151 | 252 | 252 | 627 | 2.454 | 33 KB | 57 KB | 0 | 0,008 |
| `/panel/op` | 151 | 264 | 264 | 723 | 3.294 | 80 KB | 119 KB | 0 | 0 |
| `/panel/booking` | 151 | 220 | 220 | 1.307 | 1.874 | 60 KB | 78 KB | 1 | **0,142** |

### 6.4 Cascada típica de una pantalla (`/pm`, Slow 4G, ms desde navegación)

```
  604 → 758   /api/auth/session        ← SessionProvider
  765 → 923   /api/auth/session        ← segunda vez (RequireRole / useSession)
  816 → 972   /api/ar/agent-status     ← widget A&R global
  821 → 979   /api/pm/releases/dashboard-calendar
  823 → 986   /api/studio-bookings?…
  825 → 1015  /api/studio-bookings/artists
  827 → 1001  /api/me
```
Cada una de esas 7 llamadas ejecuta en el servidor `SELECT * FROM app_users` (callback `jwt` de NextAuth) y `SELECT value FROM app_settings`. En la medición completa: **789 lecturas de `app_users` y 273 de `app_settings` sobre 1.838 sentencias**.

### 6.5 Lighthouse 12 (desktop, local)

| Pantalla | Performance | Accesibilidad | Buenas prácticas | FCP | LCP | TBT | CLS | Fallos a11y |
|---|---|---|---|---|---|---|---|---|
| Landing | 94 | 100 | 100 | 0,2 s | 1,6 s | 40 ms | 0 | — |
| Dashboard | 100 | 96 | 96 | 0,2 s | 0,7 s | 0 | 0 | tamaño de objetivos táctiles, nombre accesible ≠ texto |
| PM | 100 | 90 | 100 | 0,2 s | 0,7 s | 0 | 0,003 | contraste, objetivos táctiles, nombre accesible |
| Legal | 94 | 95 | 100 | 0,2 s | 0,7 s | 0 | 0,145 | objetivos táctiles, nombre accesible |
| Management | 88 | 87 | 100 | 0,2 s | 0,7 s | 0 | 0,233 | contraste, `select` sin etiqueta, objetivos táctiles |

### 6.6 Móvil (iPhone 13, 390 px)

| Pantalla | Ancho real del documento | Elementos táctiles < 32 px | Observación |
|---|---|---|---|
| `/` | 407 px | 0/10 | leve desborde |
| `/dashboard` | 390 | 21/29 | nav de 8 pestañas en 3 filas |
| `/pm` | **702 px** | 9/17 | **desborda**: título 2 líneas, grilla fija |
| `/panel/ar` | **962 px** | 0/14 | **desborda**: barra de 9 botones |
| `/panel/management` | 390 | 13/130 | 130 elementos clicables en la vista inicial |
| `/panel/legal`, `/panel/booking`, `/panel/op` | 390 | 6–9 | OK |

### 6.7 Otras observaciones de rendimiento

- **Landing**: `app/page.tsx:243` aplica `mask-image:url(/vpo-logo.png)` → descarga el PNG original de **1,17 MB** (2539×1298) además del WebP de 52 KB que genera `next/image`. Con `preload` en dos `<Image>` del mismo recurso.
- **`AutoUpdate`** consulta `/api/version` cada 30 s por pestaña abierta, más en cada `focus`/`visibilitychange`: con 20 personas × 8 h son ~19.000 invocaciones/día solo para eso.
- **`/api/ar/agent-status`** se pide en cada carga de página para todos los usuarios, aunque el widget solo se muestre a quien tiene `editar_ar`.
- **`data/tracks.json` (344 KB) y `por_compania.json` (276 KB)** se importan desde componentes `"use client"` y viajan al navegador.
- **`framer-motion`** (≈40 KB gz) solo se usa en 2 archivos (hero y dashboard).
- **Sin `loading.tsx`, `error.tsx` ni `not-found.tsx`** en ningún segmento; sin `Suspense`; sin cache (`unstable_cache`/`revalidate`) en ninguna lectura; 206 usos de `backdrop-filter` (costoso en GPU, especialmente en móviles).
- **Build**: 29 s, 4,6 MB de estáticos, 91 MB de servidor (11 MB en `api/`). Chunk más grande 440 KB (131 KB gz).

---

## 7. Errores y riesgos por severidad

### Críticos (actuar antes de cualquier otra cosa)

| ID | Riesgo | Evidencia |
|---|---|---|
| S-1 | Endpoint público que **escribe** en Notion y lista acuerdos | `app/api/releases/route.ts` sin `auth()` |
| S-2 | RCE en Next.js 16.2.12 (optimizador de imágenes AVIF) | `npm audit`: 2 críticas, fix `next@16.5.1` |

### Altos

| ID | Riesgo | Evidencia |
|---|---|---|
| S-3 | Contraseña común entre cuentas | `createUserWithSharedPassword`, UI "Accesos rápidos" |
| S-4 | `/api/ranking` público | sin `auth()` |
| S-5 | Crons abiertos si falta `CRON_SECRET` | condición `process.env.CRON_SECRET && …` |
| S-6 | Sin cabeceras de seguridad ni CSP | `next.config.ts`, sin `proxy.ts` |
| A-1 | **Cascada de sesión + consulta a BD por request**: 43 % de todas las sentencias SQL son `SELECT * FROM app_users` | `auth.ts` callback `jwt`; medición §6.4 |
| A-2 | **Auto-esquema en arranque en frío**: 254 DDL; hasta 57 en un solo módulo (Tour Manager) | `lib/db/*.ts`, §4 |
| A-3 | 26 vulnerabilidades (17 altas) en dependencias | `npm audit` |
| A-4 | Sin tests, sin CI, sin validación de entrada | repositorio |
| A-5 | Datos operativos en documentos de Google públicos | §5 S-10 |
| A-6 | Consultas a tablas de otro módulo sin `ensure*` → falla en BD nueva o al desplegar un módulo antes que otro (17 errores en la medición) | `lib/arMarketIntelligence.ts`, `lib/arAlertDetectors.ts`, `lib/arArtistProfile.ts` (`ar_opportunities`); `lib/db/cmMaterialRequests.ts`, `lib/pmTaskStatus.ts` (`cm_launches`) |
| A-7 | Sync DocuSign→Legal sin revisión humana | `lib/legalDocusignSync.ts` |

### Medios

| ID | Riesgo | Evidencia |
|---|---|---|
| S-7 | Token de hoja de ruta con `Math.random()` | `lib/db/tourManager.ts:497` |
| S-8 | Sin rate limiting ni cuotas en IA/mails | global |
| S-9 | Páginas privadas sin protección en servidor | `RequireRole` |
| S-11/S-12 | Destinatarios y contacto hardcodeados | `lib/email.ts`, `lib/emailAuth.ts`, `lib/geocoding.ts` |
| M-1 | Landing 1,5 MB; PNG 1,17 MB por `mask-image` | `app/page.tsx:243` |
| M-2 | CLS 0,14–0,23 en Legal, Booking, Management, CM | §6.3 |
| M-3 | Desborde horizontal en móvil (`/pm` 702 px, `/panel/ar` 962 px) | §6.6 |
| M-4 | Tres fuentes de catálogo + dedup en memoria; dos tablas de asignación PM | §4 D-2, D-3 |
| M-5 | Uso del servidor demo público de OSRM (`router.project-osrm.org`) y de Nominatim sin acuerdo: ambos prohíben uso productivo intensivo y pueden bloquear la IP de Vercel | `lib/routing.ts`, `lib/geocoding.ts` |
| M-6 | Scraping HTML/CSV de Drive y Sheets: se rompe con cualquier cambio de Google | `lib/googleDriveScrape.ts`, `*SheetSync.ts` |
| M-7 | `sync-listeners` sin `maxDuration` e iterando el roster de forma secuencial (2 llamadas externas por artista) | `app/api/cron/sync-listeners/route.ts` |
| M-8 | `/acceso-denegado` no existe (404) aunque `homeFor()` y el login redirigen ahí | `packages/shared/permissions.ts`, `app/page.tsx` |
| M-9 | 65 errores de lint (comillas sin escapar en PDFs, `require()` en móvil) y `jsx-a11y/alt-text` | `eslint .` |
| M-10 | `<html lang="en">` y `<title>Discográfica</title>` en una app en español llamada VPO CORP | `app/layout.tsx` |
| M-11 | `next-auth` en beta; `nodemailer` 8 vulnerable | `package.json` |
| M-12 | Widget A&R y `AutoUpdate` generan tráfico de fondo permanente | §6.7 |
| M-13 | Seeds duplican DDL a mano (riesgo de desincronización ya ocurrido: bug `uses_shared_password`) | `scripts/*.mjs` |

### Bajos

| ID | Riesgo | Evidencia |
|---|---|---|
| S-13/S-14/S-15 | ver §5 | |
| B-1 | 21 copias de `sessionUser()`; 53 rutas usan `auth()` directo (sin Bearer) y 61 no sirven a móvil | `grep` |
| B-2 | 23 `alert()/confirm()` nativos; 0 toasts; 83 "Cargando…" sin skeleton | `grep` |
| B-3 | 19 `<img>` vs 4 `next/image`; 14 `aria-*` en 160 componentes | `grep` |
| B-4 | 32 `console.log/error` sin logger estructurado ni Sentry/observabilidad | `grep` |
| B-5 | `README.md` web y móvil son plantillas; no hay doc de variables de entorno (21 variables usadas, `.env.local.example` lista 2) | repositorio |
| B-6 | `public/next.svg`, `vercel.svg`, `globe.svg`, `window.svg`, `file.svg` sin uso | `public/` |
| B-7 | `fetch` dentro del render en `panel/artista` | `app/panel/artista/page.tsx:23` |
| B-8 | 10 commits de `api/seguimiento` en historial sin código vivo | `git log` |

---

## 8. Procesos redundantes y deuda de código

| Redundancia | Magnitud | Impacto |
|---|---|---|
| `sessionUser()` duplicada por archivo | 21 copias (rizzvor, booking, legal, publishing) frente al helper `lib/session.ts` | Cualquier cambio de auth se replica 22 veces; móvil no funciona en esas rutas |
| Shells/cabeceras por módulo | 8 `*Shell` + nav propio del dashboard + 19 botones "Cerrar sesión" | Cada módulo "se siente una app distinta" (cita de `theme.ts`) |
| Estilos | 56 archivos con `<style>` inline, 14 constantes `*_STYLES`, 30 prefijos de clase (`cm-`, `op-`, `legal-`, `pmx-`, `bkc-`, `spx-`, `acc-`, `rlx-`, `rzd-`…), 65 hex distintos, 25 tamaños de fuente | Tailwind 4 está instalado pero casi no se usa (1.719 `className` en su mayoría con clases propias) |
| Módulo OP | 20 páginas, 28 rutas, 9 módulos de BD, ~2.300 líneas con < 15 % de diferencia entre copias | Debería ser 1 página + 1 ruta + 1 módulo genérico parametrizados |
| Calendarios | `ReleaseCalendar` importado en 13 archivos; `StudioCalendar`/`ManagementMeetingsCalendar` en 7; cada módulo pide los mismos datos por su cuenta | Mismo dato pedido N veces, sin cache |
| Catálogo | 4 fuentes (§4 D-2) + 1,1 MB de JSON en el repo | Totales inconsistentes, lógica de dedup repetida |
| Rosters | 3 listas hardcodeadas + tabla `artists` | Deploy para dar de alta un artista |
| Parsers CSV | `parseCSV` copiado en `bookingSheetSync.ts` y `fonogramasSheetSync.ts` | — |
| Clientes Gemini | 9 libs definen su propio `MODEL` y su propio `fetch` a `generateContent` | Sin cliente único, sin reintentos homogéneos, sin medición de tokens/costos |
| Seeds vs `ensure*` | 4 scripts repiten el DDL | Ya causó un bug (`uses_shared_password`) |
| Tipos | `lib/permissions.ts` y `lib/sellos.ts` son *shims* de `packages/shared`; 184 + 18 imports apuntan al shim en vez del paquete | Limpieza pendiente |

---

## 9. Integraciones y automatizaciones

| Integración | Uso | Credencial | Estado / riesgo |
|---|---|---|---|
| Vercel Postgres / Neon | toda la BD | `POSTGRES_URL` | OK. Driver HTTP (una conexión por sentencia): penaliza los 254 DDL y los `SELECT` repetidos |
| Vercel Blob (privado) | audio WAV ≤ 700 MB, portadas, PDFs, fotos | implícita | OK; proxy con verificación por fila. 92/94 contratos legales son links a Drive, no blobs |
| Gemini (`gemini-flash-latest`, `-lite-latest`) | plan de marketing (PDF), A&R (perfil, estrategia, scouting, chat, alertas, tendencias, resumen de mercado), CM (sugerencias), Legal (clasificación DocuSign) | `GEMINI_API_KEY` | Sin cliente central, sin cache de prompts, sin presupuesto ni métrica de tokens; timeouts de 60 s bien aplicados |
| Chartmetric | oyentes mensuales diarios (cron) | `CHARTMETRIC_REFRESH_TOKEN` | Verificado 2026-08-04; bucle secuencial; sin `maxDuration` |
| Spotify (OAuth cuenta del sello) | creación de playlists desde Drive | `SPOTIFY_CLIENT_ID/SECRET` + refresh token en BD | Buen diseño (reconexión desde la app) |
| DocuSign (JWT grant) | importación de sobres completados, cron horario | 5 variables + `patches/docusign-esign+10.0.0.patch` | Automático sin revisión; parche sobre SDK UMD legado |
| Notion | acuerdos (legado) | `NOTION_TOKEN`, `NOTION_DATABASE_ID` | Endpoint público (S-1); el dashboard muestra error si no está configurado |
| Resend | reset de contraseña, alerta de bloqueo | `RESEND_API_KEY`, `RESEND_EMAIL_DOMAIN` | OK |
| Gmail / nodemailer | notificación de lanzamiento con adjuntos (≤ 17 MB) | `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Destinatarios hardcodeados; `waitUntil` correcto; `nodemailer@8` vulnerable |
| Google Sheets / Drive | agenda booking, catálogo, playlists | ninguna (documentos públicos) | Frágil e inseguro (S-10, M-6). Debería usar la API de Google con cuenta de servicio |
| Nominatim / OSRM / tiles OSM | geocodificación, rutas, mapas | ninguna | Servicios comunitarios con política de uso restrictiva (M-5) |
| Apple Calendar (`.ics`) | feed de reuniones por token | — | OK |
| Crons Vercel | 3 | `CRON_SECRET` opcional | S-5, M-7 |
| App móvil → API | Bearer JWT | `MOBILE_JWT_SECRET` | 61 rutas no aceptan Bearer |

**Automatizaciones existentes**: sync diario de oyentes, sync horario de DocuSign, escaneo diario A&R (roster, catálogo, alertas, resumen de mercado), auto-actualización de pestañas al desplegar, notificación por mail de cada lanzamiento, geocodificación y ruta al guardar una hoja, sugerencias CM, alertas por umbral.

**Automatizaciones ausentes que el Master Plan pide**: ninguna automatización dispara desde cambios de datos (no hay colas ni webhooks entrantes: DocuSign se *consulta* cada hora en vez de recibir el webhook); no hay recordatorios (reuniones, releases sin firmar, splits incompletos); no hay informes periódicos por mail; no hay sincronización de regreso a Google Sheets.

---

## 10. Costos y escalabilidad

No hubo acceso a la facturación de Vercel ni de los proveedores; lo siguiente es una **estimación por arquitectura** que conviene validar con las facturas reales.

| Rubro | Driver de costo hoy | Riesgo de escala |
|---|---|---|
| Vercel (funciones) | ~19 k invocaciones/día de `/api/version` (AutoUpdate), `/api/ar/agent-status` y `/api/auth/session` ×2 en cada carga, 3–11 APIs por pantalla | Lineal con usuarios × pestañas abiertas; se reduce 60–70 % con las mejoras 2 y 4 de §14 |
| Vercel (duración) | `ingest` hasta 300 s, `ar-scan` 90 s, `narrative`/`market-snapshot` 90 s, `sync-listeners` sin límite | Cada ejecución larga de IA cuesta minutos de cómputo; sin cuota por usuario |
| Neon / Postgres | 254 DDL por arranque en frío + 1 `SELECT app_users` por request | Con Neon "compute hours" y escalado a cero, los arranques en frío de BD + de función se suman |
| Blob | WAV hasta 700 MB por fonograma, sin política de retención ni borrado | El almacenamiento crece sin tope (≈ $0,023/GB·mes); nada borra blobs huérfanos |
| Gemini | 10 llamadas distintas, prompts de hasta ~100 KB de código de contexto, resumen diario automático + chat libre | Bajo hoy; sin medición. Scouting/chat sin límite por usuario |
| Chartmetric | plan de API (según contrato) | Fijo |
| DocuSign | plan de API | Fijo |
| Resend / Gmail | volumen bajo | Gmail app password: límite diario de Google y riesgo de bloqueo de cuenta |
| OSM / Nominatim / OSRM | gratis | Bloqueo si crece el uso; migrar a proveedor con SLA (Mapbox/Google) tiene costo pero elimina el riesgo |

**Escalabilidad**: para el tamaño actual (decenas de usuarios internos, miles de filas) la arquitectura alcanza. Los límites aparecen en: (a) consultas sin paginación que cargan tablas enteras al cliente (`listAllReleases`, `artists`, `legal_contracts`, `sheet_fonogramas`), (b) el patrón `ensure*Schema` que multiplica el costo de cada instancia nueva, (c) la cascada cliente que multiplica requests por usuario, (d) 206 `backdrop-filter` que castigan a móviles de gama media, y (e) los bucles secuenciales de los crons (sync-listeners y DocuSign) que no paralelizan ni reanudan.

---

## 11. Diseño y experiencia de usuario → base del **VPO Design System**

### 11.1 Identidad

- **Logo**: marca "VPO" con relleno metálico cepillado (plata → teal) y "C O R P" espaciado debajo. Archivos: `public/vpo-logo.png` (2539×1298, 1,2 MB, RGBA), `assets/brand/vpo-mark.png` (2459×1218), `assets/brand/icon-1024.png` (ícono app). **No existe versión SVG ni variante monocromática**; el hero traza el contorno a mano (`VPO_TRACE_PATH`) en coordenadas del PNG.
- **Marca de agua**: el logo al 5 % de opacidad, desaturado, fijo arriba a la derecha en todas las pantallas (`VpoWatermark`); además cada módulo imprime su nombre en mayúsculas al 5 % arriba a la izquierda (`ModuleWatermark` / `.pmx-watermark`). Las dos marcas de agua compiten y el botón "volver" fijo se superpone al *kicker* del módulo (visible en Legal y OP).
- **Tono visual**: "monocromo verdadero" (negro → grafito → humo → plata → blanco), profundidad por luminancia, desenfoque y luz; glassmorphism con brillo diagonal; un único color (teal del logo) usado con moderación. Lenguaje de interfaz: español rioplatense (voseo), consistente.

### 11.2 Tokens actuales (`app/globals.css` ↔ `packages/shared/src/theme.ts`)

**Color**

| Token | Valor | Uso |
|---|---|---|
| `--bg-0` / `--bg-0b` | `#08080a` / `#0d0d10` | fondo base / degradado atmosférico |
| `--bg-1` / `--bg-2` / `--bg-3` | `#17171a` / `#1f1f23` / `#28282d` | superficies densas, inputs, paneles |
| `--line` / `--line-soft` | `#38383e` / `#232327` | bordes |
| `--text-1` / `--text-2` / `--text-3` | `#f5f5f7` / `#a9a9b0` / `#6f6f77` | texto primario / secundario / terciario |
| `--accent` / `--accent-ink` | `#dcdde2` / `#131316` | acento plata (CTAs, nav activa, cifras) · `--accent-gradient` 155° `#f2f2f5→#c3c4cb` |
| `--accent-color` / `-ink` / `-glow` | `#3fc6d1` / `#062326` / `rgba(63,198,209,.35)` | teal del logo: foco, hover, un segmento de gráfico |
| `--good` / `-bg` / `-ink` | `#8fb98a` / 13 % / `#c3e0be` | estado positivo |
| `--warn` / `-bg` / `-ink` | `#c9a86a` / 13 % / `#e8d3a4` | advertencia |
| `--crit` / `-bg` / `-ink` | `#c98a86` / 15 % / `#edbab6` | error / bloqueado |
| `--glass-bg` / `-strong` | degradado 155° blanco 22 %→3,5 %→0,8 % (32 %→6 %→1,5 %) | cromo, tarjetas, modales |
| `--glass-border` / `--glass-blur` | `rgba(255,255,255,.3)` / 36 px (52 px strong) | |
| `--accent-glass-bg` / `-border` | plata translúcida 42 %→10 %→2,5 % / 65 % | botones principales |
| `--gold` / `--gold-ink` | alias de `--accent` | legado (landing, `/nuevo`) |

**Radios**: 10 / 14 / 20 / 28 px y píldora (999). **Sombras**: `--shadow-sm/md/lg/accent/glass/glass-lg` (con borde superior interno de 1 px que "vende" el vidrio). **Movimiento**: `--ease-out cubic-bezier(.16,1,.3,1)`, 150 / 250 / 450 ms; respeta `prefers-reduced-motion`.

**Tipografía**: `--font-display: -apple-system, "SF Pro Display", ui-sans-serif, "Segoe UI", Helvetica, Arial`. Se cargan además Geist y Geist Mono por `next/font` (52 KB woff2) pero **solo se exponen como `--font-sans/--font-mono` y ningún componente las usa** (27 `font-family: var(--font-display)`, 2 `monospace`, 0 referencias a Geist fuera de `layout.tsx`). Resultado: en Windows/Android la interfaz se ve en Segoe/Roboto, no en la fuente de marca.

Escala real en uso (web): 8, 9, 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15, 15.5, 16, 17, 18, 19, 20, 21, 22, 24, 26, 28, 32, 48, 56 px — **28 tamaños**, con 13 / 12.5 / 13.5 / 12 px dominando el cuerpo (texto pequeño para una herramienta de uso diario). Móvil ya tiene una escala formal de 10 roles en `theme.type` (display 28 → caption 10.5) que la web no adoptó.

**Espaciado**: móvil define grilla de 8 pt (`space.xs 4 → 5xl 48`); la web usa valores ad hoc (`padding: 2.5rem 2rem 0`, `gap: 14px`, `margin-bottom: 1.75rem`…). Anchos de contenedor: 520 / 980 / 1000 / 1100 / 1120 / 1680 / 1800 px según módulo. *Breakpoints* dispersos: 520, 640, 720, 860, 900, 1100 px.

### 11.3 Componentes existentes (inventario para formalizar)

| Familia | Implementaciones encontradas | Para el Design System |
|---|---|---|
| Botón primario (glass plata) | `.pmx-big-btn`, `.acc-btn`, `.araw-send`, `.legal-*`, botones inline con `var(--accent-glass-bg)` | `Button` variants: primary / secondary (`.acc-btn-ghost`) / danger (`.acc-btn-danger`) / icon (BackButton) |
| Tarjeta glass | `.glass`, `.glass-strong`, `.pmx-card`, `.kpi`, `.card`, `.acc-card`, `.pmx-fono-card`… | `Card` (default / strong / dense) + `KpiTile` |
| Badge de estado | `.pmx-badge`, `Badge` de Legal (`ESTADO_BADGE`), `.acc-badge.on/off`, `estadoColor` del dashboard (8 colores propios) | `StatusBadge` con mapa semántico único (good/warn/crit/neutral) |
| Input / Select / Textarea | `.acc-input`, `.rlx-input`, `inputStyle` de Legal/PM, inline `style={{…}}` | `Field` + `Input` con estado de error y foco teal |
| Shell de módulo | 8 `*Shell` + nav pill del dashboard | `AppShell` único: marca, módulo, avatar, nav, "Mi cuenta", "Cerrar sesión" |
| Calendarios | `ReleaseCalendar` (día/semana/mes), `StudioCalendar`, `ManagementMeetingsCalendar`, calendario CM | `Calendar` compuesto con *data provider* |
| Tablas | `table/th/td` restyleadas por módulo (OP, catálogo, usuarios) | `DataTable` con ordenación y paginación |
| Modal / drawer | `DrillDown`, `DocusignImportModal`, formularios en overlay | `Dialog` accesible (foco, `Esc`, `aria-modal`) |
| Toast / alertas | **no existe**; 23 `alert()/confirm()` y banners rojos inline | `Toast` + `ConfirmDialog` |
| Loading / vacío | "Cargando..." ×83, mensajes de vacío en texto | `Skeleton`, `EmptyState` (icono, texto, acción) |
| Avatar | `.pmx-profile-avatar`, iniciales en Management, widget A&R | `Avatar` (imagen / iniciales / tamaño) |
| Marca de agua | `VpoWatermark`, `ModuleWatermark`, `.pmx-watermark` | una sola `Watermark` con posición y texto |
| Gráficos | donut SVG a mano, barras SVG a mano en Ranking | `Donut`, `BarList` con paleta `COLORS` = `[teal, #eef0f4, #9a9da8, #71737d, #4d4f57, #2f3036]` |
| Mapa | Leaflet en Booking y Tour Manager (+ mapa estático en PDF) | `MapView` con tema oscuro y proveedor con licencia |
| PDF | 4 documentos `@react-pdf` con estilos propios | plantilla PDF con marca |

### 11.4 Experiencia de usuario: hallazgos

- **Navegación**: no hay nav global; cada módulo decide. El botón "volver" global usa `router.back()` (depende del historial, no de la jerarquía) y se superpone con títulos. Un usuario multi-rol cambia de módulo volviendo al login.
- **Estados**: sin skeletons; el contenido "salta" (CLS 0,14–0,23); errores de integración (Notion) se muestran como banner rojo permanente en el dashboard de admin; diálogos nativos del navegador para confirmar borrados.
- **Formularios**: `NuevoLanzamientoForm` de 1.875 líneas con validación manual; sin autosave (aunque `AutoUpdate` respeta `__unsavedForm`); fechas y horas en texto libre en varios lugares.
- **Accesibilidad**: 14 atributos `aria-*` en 160 componentes; contraste insuficiente en texto terciario (`#6f6f77`: 4,0:1 sobre `#08080a`, 3,6:1 sobre `#17171a` y 3,3:1 sobre `#1f1f23`, por debajo de 4,5:1) y en botones secundarios; `select` sin etiqueta en Management; objetivos táctiles < 32 px en la mayoría de los módulos; `lang="en"`.
- **Móvil (web)**: dos pantallas desbordan; nav del dashboard en tres filas; 130 elementos clicables en la vista inicial de Management.
- **Landing**: exige desplazarse 140 dvh para llegar al login ("Desplazate para ingresar ↓"); el trazo animado del logo es un diferencial estético valioso, pero cuesta 1,2 MB y 2 s en 4G antes de poder iniciar sesión.
- **Consistencia**: el dashboard mantiene una nav "Centro de control"; PM usa cabecera gigante con avatar; Legal/OP usan *kicker* + título; A&R, barra de botones; CM, pestañas subrayadas. Cuatro patrones de cabecera distintos en la misma app.
- **Lo que funciona bien y hay que conservar**: paleta y profundidad (la app se ve premium), calendarios de lanzamientos coherentes entre módulos, mensajes en voseo claros y específicos, foco teal, respeto por `prefers-reduced-motion`, botones "Hoy / Semana / Mes" en todos los calendarios.

---

## 12. Inteligencia artificial

| Caso | Lib | Modelo | Observación |
|---|---|---|---|
| Plan de marketing personalizado (PDF) | `lib/gemini.ts` | `gemini-flash-lite-latest` | Esquema JSON fijo, fechas calculadas en código, links solo desde `content-examples.json` (buena práctica anti-alucinación) |
| Perfil creativo / de oportunidad por artista | `arArtistProfile.ts` | `gemini-flash-latest` | 60 s de `maxDuration` |
| Estrategia por artista, scouting, tendencias, catálogo | `arArtistStrategy.ts`, `arScouting.ts`, `arCatalogRevival.ts` | `gemini-flash-latest` | |
| Resumen de mercado diario + histórico | `arMarketIntelligence.ts` | `gemini-flash-latest` | `withTimeout` 60 s en cron |
| Chat con persona configurable | `arChat.ts` + widget | `gemini-flash-latest` | Aislamiento por `user_email` en la consulta; historial en BD |
| Sugerencias de contenido CM | `cmSuggestions.ts` | `gemini-flash-latest` | |
| Clasificación de documentos DocuSign | `legalDocClassifier.ts` | `gemini-flash-latest` | Decide registros legales sin revisión |

**Fortalezas**: salidas con esquema, timeouts, degradación controlada cuando falta la clave, aliases de modelo para no quedar atados a una versión.
**Carencias**: sin cliente central (9 copias del `fetch`), sin cache ni deduplicación de prompts, sin registro de costo/tokens/latencia, sin evaluación de calidad, sin *human-in-the-loop* donde la salida tiene efectos legales, sin cuotas por usuario, sin *streaming* en el chat (espera hasta 60 s en silencio). El "Asistente" del dashboard es un placeholder: no hay IA transversal (búsqueda, resumen de un artista cruzando módulos, redacción de mails, autocompletado de formularios) que es donde el Master Plan pone el foco.

---

## 13. Calidad de código: resumen numérico

| Indicador | Valor |
|---|---|
| Archivos TS/TSX (web + shared) | 531 · 60.502 líneas |
| App móvil | 54 archivos · 6.494 líneas |
| Archivo más grande | `app/pm/NuevoLanzamientoForm.tsx` 1.875 líneas |
| `"use client"` | 150 / 160 componentes |
| `tsc` | 0 errores |
| `eslint` | 65 errores · 52 warnings (41 en `scripts/generate-plan-base-pdf.tsx`, resto en PDFs y móvil) |
| `npm audit` | 2 críticas · 17 altas · 7 moderadas |
| Dependencias desactualizadas con cambio mayor | `next-auth` (beta), `nodemailer` 8→10, `framer-motion` 12→15, `docusign-esign` 10→11, `@types/node` 20→26, `typescript` 5→7, `eslint` 9→10 |
| Tests / CI | 0 / 0 |
| `try/catch` en handlers | 46 de 233 (el resto depende del 500 genérico de Next) |
| `console.*` | 32 |
| Comentarios | Excelentes: cada decisión no obvia está justificada en el código. Es un activo real para quien continúe el trabajo |

---

## 14. Las 15 mejoras de mayor impacto, por prioridad

Esfuerzo: **S** ≤ 1 día · **M** 2–4 días · **L** 1–2 semanas · **XL** > 2 semanas (una persona senior). Todas conservan el comportamiento actual visible; las de rendimiento se validan contra las mediciones de §6.

| # | Mejora | Impacto | Esfuerzo | Qué cubre | Métrica de éxito |
|---|---|---|---|---|---|
| 1 | **Cerrar seguridad urgente**: autenticar `/api/releases` y `/api/ranking`; hacer obligatorio `CRON_SECRET`; `crypto.randomBytes(32)` para tokens de hoja de ruta; crear `/acceso-denegado`; `next@16.5.1` + `npm audit fix` (sharp, postcss, undici, ws, axios, cross-spawn) | Seguridad | **S** | S-1, S-2, S-4, S-5, S-7, M-8 | `npm audit` sin críticas/altas; 0 endpoints sin auth |
| 2 | **Sesión sin consulta a BD + `proxy.ts`**: guardar roles/permisos/`sessionVersion` en el JWT y revalidar contra BD solo cada N minutos o cuando cambie `session_version`; `proxy.ts` que redirige a `/` sin JS y añade cabeceras (CSP, HSTS, X-Frame-Options, Referrer-Policy, Permissions-Policy); una sola llamada a `/api/auth/session` por carga | Velocidad · seguridad · costo | **M** | A-1, S-6, S-9, M-12 | –43 % de sentencias SQL; `/api/*` p95 < 200 ms en Vercel; cascada de 7 a 4 requests |
| 3 | **Migraciones versionadas** (p. ej. `drizzle-kit` o `node-pg-migrate`): volcar los 254 DDL a archivos numerados, tabla `schema_migrations`, correr en CI/deploy, eliminar `ensure*Schema()` de las rutas, unificar seeds con las migraciones | Velocidad · fiabilidad | **L** | A-2, A-6, D-1, M-13 | Arranque en frío sin DDL; 0 `relation does not exist` |
| 4 | **Datos del lado del servidor por pantalla**: convertir cada `page.tsx` en Server Component que obtiene sesión + datos en paralelo y los pasa a componentes cliente (o un endpoint agregado por pantalla); `loading.tsx` con skeletons; `Suspense`; cache de lecturas con `revalidate` corto | Velocidad · UX | **XL** (iterativo por módulo; empezar por PM, Dashboard, Management) | cascada §6.4, M-2, B-2 | Contenido real < 1 s en Slow 4G; CLS < 0,1 en todos los módulos |
| 5 | **VPO Design System v1**: paquete `packages/ui` con tokens (los de §11.2, formalizados en Tailwind `@theme`), escala tipográfica de 8 roles, grilla de 8 pt, breakpoints fijos (640/900/1200) y 12 componentes base (`AppShell`, `Button`, `Card`, `Field`, `StatusBadge`, `Dialog`, `Toast`, `Skeleton`, `EmptyState`, `Avatar`, `DataTable`, `Calendar`); migrar los 8 shells al `AppShell`; retirar `*_STYLES` por módulo | Estética · UX · mantenibilidad | **XL** (base **L**, migración módulo a módulo) | §8, §11, M-10, B-3 | 1 shell; ≤ 12 colores y 8 tamaños; a11y Lighthouse ≥ 95 |
| 6 | **Landing liviana**: exportar el logo a SVG (o WebP con alpha ≤ 80 KB) y usarlo también en `mask-image`; un solo `<Image>` con `priority`; `framer-motion` cargado con `next/dynamic`; login visible sin desplazarse en móvil (mantener el hero en desktop) | Velocidad · estética | **S** | M-1 | Landing ≤ 300 KB; LCP 4G < 1 s |
| 7 | **Responsive y accesibilidad**: corregir desbordes de `/pm` y `/panel/ar`, nav del dashboard en móvil, objetivos táctiles ≥ 40 px, contraste de `--text-3` y botones secundarios (≥ 4,5:1), etiquetas en `select`, `lang="es"`, título "VPO Corp" | UX | **M** | M-3, M-10, Lighthouse a11y | 0 desbordes; a11y ≥ 95 |
| 8 | **Validación y errores homogéneos**: `zod` en los 233 handlers con un helper `route()` que valida body/query, aplica auth/permiso declarativo y responde errores uniformes; reemplazar las 21 copias de `sessionUser()` por `getSessionUser` (habilita móvil en 61 rutas) | Seguridad · calidad · móvil | **L** | S-8, S-14, B-1 | 0 handlers sin validación; móvil al 100 % de rutas |
| 9 | **Unificar catálogo y asignaciones**: una tabla `tracks` canónica con `source` (pm / sheet / op) y vistas por módulo; una sola tabla de asignación PM↔artista; rosters en BD (tabla `artists.sello` + alias) y retirar `tracks.json`/`por_compania.json` del bundle | Velocidad · consistencia de datos | **L** | D-2, D-3, D-4, §6.7 | Totales iguales en dashboard/OP/PM; –620 KB de JSON en cliente |
| 10 | **Módulo OP genérico**: una página, una ruta y un repositorio parametrizados por configuración de tabla (columnas, filtros, cruces) para las 9 tablas; conservar URLs actuales | Mantenibilidad | **M** | D-7, §8 | –2.000 líneas; una sola implementación |
| 11 | **Integraciones con API oficial y licencia**: Google Sheets/Drive con cuenta de servicio (documentos vuelven a ser privados), webhook de DocuSign en lugar de cron horario, proveedor de mapas/geocodificación con SLA (o instancia propia de OSRM), destinatarios de mail en `app_settings` | Seguridad · fiabilidad · automatización | **L** | S-10, S-12, M-5, M-6, A-7 (parcial) | 0 documentos públicos; 0 scraping HTML |
| 12 | **Capa de IA transversal**: cliente Gemini único (reintentos, *streaming*, registro de tokens/costo/latencia por caso de uso, cuota por usuario), cola de revisión humana para DocuSign→Legal, y primer "Asistente VPO" real en el dashboard: búsqueda y resumen por artista cruzando PM, Legal, Publishing, Booking, CM y A&R | IA · automatización · seguridad | **L** (cliente **M**, asistente **L**) | §12, A-7, S-11 | Costo IA visible por módulo; 100 % de archivos DocuSign revisados antes de impactar |
| 13 | **Automatizaciones orientadas a eventos**: recordatorios (reunión en 24 h, release firmado sin split, split sin letra, lanzamiento a 7 días sin portada), resumen semanal por mail/`.ics`, reintentos y `maxDuration` en crons, paralelización de `sync-listeners` por lotes | Automatización · costo | **M** | M-7, §9 | Crons < 60 s; 0 ejecuciones cortadas |
| 14 | **Tests + CI**: GitHub Actions con `tsc`, `eslint`, `npm audit --audit-level=high`, `next build`, pruebas de API con Postgres efímero (los 10 flujos críticos: login/2FA, permisos por rol, release single/EP, split, release legal, uploads, share token, crons con secret) y una prueba Playwright de humo por módulo; Sentry o equivalente para errores y rendimiento | Calidad · velocidad de entrega | **M** (base) | A-4, B-4, M-9 | CI verde obligatoria para mergear; errores de producción visibles |
| 15 | **Higiene de dependencias y repositorio**: `next-auth` estable (o `@auth/core` directo), `nodemailer` 10, `docusign-esign` 11 (revisar parche), `framer-motion` 15, limpiar `public/*.svg` de plantilla, README y `.env.example` completos (21 variables), retirar shims `lib/permissions.ts`/`lib/sellos.ts`, `.github/CODEOWNERS` | Mantenibilidad | **S–M** | S-13, M-11, B-5, B-6 | `npm outdated` sin mayores; onboarding de un dev < 1 h |

**Secuencia sugerida** (un equipo de 1–2 personas, ~10 semanas): 1 → 6 → 2 → 7 → 14 (base) → 3 → 8 → 5 (base) → 9 → 4 (PM y Dashboard primero) → 10 → 11 → 12 → 13 → 15, continuando 4 y 5 módulo a módulo. Las mejoras 1, 6 y 7 pueden desplegarse en la primera semana sin riesgo funcional.

---

## 15. Anexos

### A. Reproducción de la auditoría

```bash
npm ci
npx tsc --noEmit                 # 0 errores
npx eslint .                     # 65 errores / 52 warnings
npm audit                        # 26 vulnerabilidades
npx next build                   # ~30 s
# Medición: next start + Playwright con una base Postgres local y un emulador del
# endpoint HTTP de Neon (no incluido en el repo; descrito en §1).
```

### B. Archivos clave para quien continúe

| Tema | Archivo |
|---|---|
| Auth y sesión | `auth.ts`, `lib/session.ts`, `lib/db/users.ts`, `lib/db/trustedDevices.ts` |
| Permisos | `packages/shared/src/permissions.ts` |
| Tokens de diseño | `app/globals.css`, `packages/shared/src/theme.ts` |
| Esquema | `lib/db/*.ts` (`ensure*Schema`), `scripts/seed-*.mjs` |
| Crons | `vercel.json`, `app/api/cron/*` |
| IA | `lib/gemini.ts`, `lib/ar*.ts`, `lib/cmSuggestions.ts`, `lib/legalDocClassifier.ts` |
| Integraciones | `lib/spotify.ts`, `lib/chartmetric.ts`, `lib/docusign.ts`, `lib/notion.ts`, `lib/email.ts`, `lib/emailAuth.ts`, `lib/*SheetSync.ts`, `lib/googleDriveScrape.ts`, `lib/geocoding.ts`, `lib/routing.ts` |
| Config | `next.config.ts` (deploymentId, sharp/docusign externos, `outputFileTracingIncludes`) |

### C. Variables de entorno detectadas (21)

`POSTGRES_URL`, `AUTH_SECRET` (NextAuth), `MOBILE_JWT_SECRET`, `CRON_SECRET`, `GEMINI_API_KEY`, `CHARTMETRIC_REFRESH_TOKEN`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `RESEND_API_KEY`, `RESEND_EMAIL_DOMAIN`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `NOTION_TOKEN`, `NOTION_DATABASE_ID`, `DOCUSIGN_INTEGRATION_KEY`, `DOCUSIGN_USER_ID`, `DOCUSIGN_ACCOUNT_ID`, `DOCUSIGN_PRIVATE_KEY`, `DOCUSIGN_ENV`, `VERCEL_DEPLOYMENT_ID`/`VERCEL_GIT_COMMIT_SHA` (automáticas), `NODE_ENV`. Solo 2 están documentadas en `.env.local.example`.

### D. Lo que **no** se tocó

Ningún archivo de código, configuración, dependencia ni dato fue modificado. No se ejecutó ningún deploy. La rama `main` quedó intacta. Este informe es el único cambio en la rama `claude/practical-thompson-602cah`.
