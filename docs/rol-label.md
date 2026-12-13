# Rol "label": separar Label Management de Admin

Hasta ahora la card **Label** del ingreso era el rol `admin`, el único con
todos los permisos: quien entraba a Label podía también administrar
usuarios y permisos y entrar a todos los demás módulos. Esta rama crea el
rol **`label`** para la gestión de sellos y deja `admin` solo para la
cuenta dueña de la plataforma (Salomé).

## Qué puede cada rol

| | `label` (Label Management) | `admin` |
| --- | --- | --- |
| Card de ingreso | Label | Label (mismo home) |
| Home | `/dashboard` | `/dashboard` |
| Dashboard, catálogo, catálogo distribuido, acuerdos (`/nuevo`), sellos, streamings, fonogramas, regalías | Sí | Sí |
| Playlists | Sí | Sí |
| Usuarios y permisos, Artistas (`/admin/*`) | **No** (los links no se muestran) | Sí |
| Card del agente de A&R en el dashboard y módulo A&R | **No** | Sí |
| Entrar a los otros módulos (PM, Legal, Management, Booking, …) | **No** | Sí |
| VPO AI | No (es por email, ver `docs/vpo-ai.md`) | Solo salome@mawzrecords.com |

Permisos del rol `label` (en `packages/shared/src/permissions.ts`):
`ver_label`, `editar_label` (nuevos; gatean las APIs de catálogo,
streamings y regalías), `editar_acuerdos`, `aprobar_releases`,
`subir_audio`, `subir_portada`, `ver_estadisticas`, `exportar_datos`,
`eliminar_registros`, `ver_playlists`, `editar_playlists`.

## Qué cambió en el código

- `packages/shared/src/permissions.ts`: rol `label`, permisos
  `ver_label`/`editar_label`, home, etiqueta y alta en el tipo de cuenta
  "empresa" (aparece en Usuarios y permisos como módulo "Label").
- APIs que antes pedían el rol `admin` y ahora piden `ver_label` o
  `editar_label`: `/api/catalog/tracks`, `/api/catalog/tracks/[id]`,
  `/api/catalog/dashboard-tracks`, `/api/streaming-projects` (+`/[id]`),
  `/api/royalties/[trackId]`. `/api/artists` (alta/edición de artistas
  del módulo de admin) sigue siendo solo `admin`.
- Pantallas Label con `RequireRole allow={["admin","label"]}`: dashboard,
  catálogo, catálogo distribuido, fonogramas, streamings. `/admin/*` sigue
  solo `admin`.
- Dashboard: los links "Usuarios y permisos" y "Artistas" y la card del
  agente de A&R solo se muestran a quien tiene el permiso.
- Ingreso web y app móvil: la card "Label" lleva al rol `label` (y a
  `admin`, que comparte el home).

## Cuentas a pasar a `label` (pendiente de aprobación)

No se tocó ninguna cuenta en la base real. Hasta que este código esté
publicado en producción, producción no conoce el rol `label`: una cuenta
migrada antes de tiempo quedaría sin módulo (`/acceso-denegado`).

Lista para aplicar cuando Salomé apruebe publicar:

| Cuenta | Email | Hoy | Pasa a |
| --- | --- | --- | --- |
| Agustín Argibay | _(confirmar en Usuarios y permisos)_ | admin | label |
| _Toda otra cuenta con el módulo "Admin" que no sea la de Salomé_ | _(ver columna Módulos en Usuarios y permisos)_ | admin | label |
| Salomé | salome@mawzrecords.com | admin | **admin** (no cambia) |

Desde esta rama no se puede leer la base para listar los emails: se ven
en `/admin/usuarios`, columna Módulos, filtrando los que dicen "Admin".

## Cómo aplicar (después de publicar)

1. Deploy a producción del código con el rol `label`.
2. Ver primero sin cambiar nada:
   `node --env-file=.env.local scripts/migrate-label-role.mjs --dry-run <email1> <email2> ...`
3. Aplicar: el mismo comando sin `--dry-run`. El script saca `admin` y
   agrega `label` a cada cuenta, respeta los demás roles que tenga, no
   toca nunca a salome@mawzrecords.com, y es idempotente. Las sesiones
   abiertas toman el rol nuevo en el siguiente pedido, sin volver a
   loguearse.

Alternativa sin script: en `/admin/usuarios`, para cada cuenta, destildar
"Admin" y tildar "Label" en la columna Módulos.
