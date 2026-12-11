# Corrección de seguridad — Diciembre 2026

**Rama:** `claude/practical-thompson-602cah` (misma rama de la auditoría; sin merge a `main`, sin deploy).
**Base:** hallazgos críticos y altos de `docs/auditoria-2026-12.md` (S-1, S-2, S-3, S-4, S-5, S-6; de paso S-7).
**Principio:** conservar todo lo que ya funciona. Nada de lo que no está listado acá cambió de comportamiento.

## 1. Qué cambió

| Hallazgo | Cambio | Archivos |
|---|---|---|
| S-1 `/api/releases` sin sesión | `GET` exige usuario con sesión y al menos un módulo; `POST` exige además el permiso `editar_acuerdos` (403 si no). Acepta cookie web y Bearer móvil. | `app/api/releases/route.ts` |
| S-2 Next.js 16.2.12 con CVE críticos | `next` y `eslint-config-next` → **16.5.1**; `npm audit fix` (no rompedor). `npm audit`: **0 críticas**, 7 altas que requieren cambio de versión mayor (`next-auth`→1.x, `@vercel/blob`→2.x, `nodemailer`→10.x), fuera de este alcance. | `package.json`, `package-lock.json` |
| S-4 `/api/ranking` público | Exige sesión (cookie o Bearer). La app móvil ya mandaba el Bearer, sigue funcionando. | `app/api/ranking/route.ts` |
| S-5 crons abiertos si falta `CRON_SECRET` | Guardia única `requireCronSecret()`: **503** si la variable no existe (el cron no corre), **401** si el Bearer no coincide. Aplicada a los 3 crons. | `lib/cronAuth.ts`, `app/api/cron/*/route.ts` |
| S-6 sin cabeceras de seguridad | `headers()` en `next.config.ts` para `/:path*`: HSTS (2 años, subdominios), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (cámara, micrófono, geolocalización, pago, USB bloqueados), CSP estructural `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`; `poweredByHeader: false`. La CSP **no** restringe scripts/estilos/imágenes a propósito (estilos inline en 56 pantallas, scripts inline de Next sin nonce, imágenes de Drive/Spotify/OSM/Blob): eso es un trabajo aparte con nonces e inventario de orígenes. | `next.config.ts` |
| S-3 contraseña común compartida | **Dada de baja.** Ver §2. | ver §2 |
| S-7 token de hoja de ruta con `Math.random()` | `crypto.randomBytes(32)` (256 bits). Los enlaces ya emitidos siguen válidos. | `lib/db/tourManager.ts` |

## 2. Contraseña común: qué se hizo y cómo migran las cuentas

**Antes:** el admin definía una contraseña única (`app_settings.shared_password_hash`) y daba de alta cuentas "rápidas" (`uses_shared_password = true`) que entraban con esa misma clave. Una sola credencial para N personas, sin 2FA obligatoria y sin saber quién entró.

**Ahora:**

- Se eliminaron `POST/GET /api/admin/shared-password`, `POST /api/admin/quick-add`, el panel "Accesos rápidos" de Usuarios y `createUserWithSharedPassword()`. La fila `shared_password_hash` en `app_settings`, si existe, queda inerte (nada la lee); se puede borrar a mano.
- `verifyCredentials()` ya no compara contra la contraseña común. Una cuenta con `uses_shared_password = true` devuelve el nuevo estado `needs_personal_password` **sin importar qué contraseña se escriba** y **sin sumar al bloqueo por intentos**. Las cuentas, roles, permisos e historial se conservan tal cual.
- **Login web:** `/api/auth/login-check` responde `403 { needsPersonalPassword: true }` y la pantalla de ingreso muestra el aviso con un botón **"Enviarme el enlace para crear mi contraseña"**, que usa el flujo existente de "olvidé mi contraseña" (token de 32 bytes, 30 min, un solo uso, solo se guarda el hash). El mail cambia de texto a "Creá tu contraseña personal".
- **Login móvil:** `/api/auth/mobile-login` responde `403 { needsPersonalPassword, error }` con la indicación de pedir el enlace desde la web.
- **Admin:** en Usuarios cada cuenta pendiente muestra la etiqueta **"Sin contraseña propia"**, un aviso arriba con el conteo, y el botón **"Enviar enlace"** (acción `send_password_link` en `PATCH /api/admin/users/[email]`). Si Resend no está configurado responde 502 con el motivo y sugiere **"Reset pass"** (que sigue existiendo y también deja `uses_shared_password = false`).
- **Sesiones ya abiertas con la contraseña común** se invalidan en el callback `jwt` (cualquiera del grupo podía haberlas iniciado). La persona vuelve a entrar en cuanto crea su contraseña. Los Bearer móviles no consultan la BD (hallazgo aparte, A-x de la auditoría), así que un token móvil emitido antes expira solo a los 7 días.

**Requisito "la sesión queda abierta en sus dispositivos":** definir o cambiar la contraseña (desde Mi cuenta o desde el enlace del mail) **ya no cierra ninguna sesión**: ni la propia ni las de otros dispositivos. Antes `change-password` y `reset-password` llamaban a `forceLogout()`. Para cerrar sesiones queda la acción explícita:

- **Mi cuenta → "Cerrar sesión en todos mis dispositivos"** (nuevo, `POST /api/account/logout-everywhere`): sube `session_version` y revoca dispositivos de confianza de 2FA. Pide confirmación.
- **Usuarios → "Cerrar sesiones"** (admin, ya existía).

Lo que **no** cambió: 2FA TOTP + códigos de respaldo + dispositivo de confianza (`vpo_td`), bloqueo tras 5 intentos fallidos en 15 min con alerta por mail, alta normal de usuarios con contraseña (botón "+ Nuevo usuario"), "Reset pass" del admin, `resetPassword()` sigue revocando dispositivos de confianza (los dispositivos piden código de nuevo en el próximo login, pero las sesiones no se cierran).

## 3. Cómo se probó

Entorno local reproducible (misma receta que la auditoría, anexo A): Postgres 16 local detrás de un relay WebSocket y un emulador del endpoint HTTP de Neon, `next build` + `next start`, cuentas de prueba sembradas a mano.

- `npx tsc --noEmit`: 0 errores. `next build`: OK en 24 s. ESLint sobre los archivos tocados: 0 errores nuevos (queda 1 error preexistente en `app/reset-password/page.tsx:32`, `set-state-in-effect`, no tocado).
- **`scripts/security-smoke.mjs`** (nuevo, solo HTTP, reutilizable contra un preview): **46/46** comprobaciones. Cubre cabeceras; `/api/releases` y `/api/ranking` 401 sin sesión y 200 con sesión; crons 401 sin/mal Bearer y 200 con el correcto; endpoints de contraseña común → 404; login normal; **cambiar contraseña desde el dispositivo B deja abiertas las sesiones de A y B**, la vieja deja de servir, la nueva sirve en C; `logout-everywhere` cierra A, B y C; 2FA (setup, confirm, login sin código rechazado, con código acepta, dispositivo de confianza, código incorrecto rechazado, disable); bloqueo tras 5 intentos → 429 y rechazo de la contraseña correcta durante el bloqueo.
- Crons sin `CRON_SECRET` definido (segunda instancia sin la variable): los tres responden **503** y no ejecutan.
- Camino de migración de una cuenta heredada (prueba local con acceso a la BD para inyectar el hash del token, porque el enlace solo viaja por mail): login-check 403 `needsPersonalPassword`, signIn rechazado, 0 intentos sumados al bloqueo, mobile-login 403, forgot-password crea el token, `reset-password` acepta el token una sola vez, deja `uses_shared_password = false` **sin tocar `session_version`**, el login con la contraseña personal funciona, una sesión de una cuenta marcada `uses_shared_password` queda invalidada y vuelve a ser válida al tener contraseña propia, `send_password_link` del admin responde 502 claro sin Resend y 403 sin sesión.

Para correrlo contra un preview:

```bash
SMOKE_BASE_URL=https://<preview>.vercel.app \
SMOKE_EMAIL=<cuenta sin 2FA> SMOKE_PASSWORD=<su contraseña> \
SMOKE_2FA_EMAIL=<cuenta de prueba> SMOKE_2FA_PASSWORD=<su contraseña> \
CRON_SECRET=<el del proyecto> \
node scripts/security-smoke.mjs
```

La cuenta de `SMOKE_2FA_*` termina bloqueada 15 minutos (comportamiento esperado); la de `SMOKE_EMAIL` vuelve a su contraseña original y queda sin sesiones abiertas.

## 4. Antes de desplegar (checklist para el sí explícito)

1. **`CRON_SECRET` tiene que existir en Vercel** (Production y Preview). Si falta, los 3 crons devuelven 503 y no corren. Vercel manda el Bearer solo cuando la variable está definida en el proyecto.
2. **`RESEND_API_KEY` y `RESEND_EMAIL_DOMAIN`** configurados, o las cuentas heredadas no reciben el enlace (queda el "Reset pass" del admin como alternativa).
3. Listar quiénes van a necesitar el enlace: `SELECT email, name FROM app_users WHERE uses_shared_password AND active;`. Avisarles antes del deploy que la contraseña común deja de funcionar y que el login les ofrece el enlace.
4. Opcional, después: `DELETE FROM app_settings WHERE key = 'shared_password_hash';`.
5. Verificar en el preview que ninguna pantalla embebida en iframe externo dependa del sitio (la CSP ahora lo prohíbe) y que las cabeceras no afecten el proxy de imágenes privadas (en local no afectaron).
6. Correr `scripts/security-smoke.mjs` contra el preview.

## 5. Pendiente fuera de este alcance

- 7 vulnerabilidades altas de `npm audit` que requieren mayor: `next-auth` 5 beta → 1.x (migración de API), `@vercel/blob` 1 → 2, `nodemailer` 8 → 10.
- CSP completa con nonces (`script-src`, `style-src`, `img-src`, `connect-src`).
- Rate limiting en `forgot-password` (puede disparar mails ilimitados; preexistente, S-8).
- Bearer móvil sin verificación de `session_version`/`active` en cada request (A-x).
- Error de lint preexistente en `app/reset-password/page.tsx:32`.
