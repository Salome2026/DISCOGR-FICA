# Booking · Agenda de contactos por zona

Pantalla: `/panel/booking` → tarjeta **Agenda de contactos** (`app/panel/booking/ContactsPanel.tsx`).

## Qué hace

- **Pestañas por zona** con conteo: Capital Federal · Zona Norte · Zona Sur · Zona Oeste · Interior de Buenos Aires · Provincias · Países (y "Sin zona" si hay contactos sin ubicación).
- Dentro de cada zona, sub-fichas por **provincia** (en Provincias), **país** (en Países) o **ciudad / partido** (en el resto).
- Filtros combinables: búsqueda libre, **tipo** (boliche / fiesta nacional / fiesta provincial / festival privado / municipio / provincia / productora), **estado**, **género** que programa y el tilde "Solo los que responden".
- **Verde** = contacto que responde (`estado` = *Respondió* o *Activo*). Las demás tarjetas quedan en el color normal.
- Cambio rápido de estado desde la tarjeta (desplegable). Al pasar a *Enviado* se completa la fecha de envío; al pasar a *Respondió* / *Activo*, la fecha de respuesta (solo si estaban vacías).
- Formulario completo: tipo, organismo / fiesta, persona y cargo, géneros (tildes), ubicación, **zona** (automática por ciudad/provincia/país, o elegida a mano), contacto (tel, WhatsApp, IG, email, web), seguimiento (fechas, última novedad, observaciones, fuente).
- Botón **Importar fiestas y municipios 2027** (solo admin): carga `data/booking-contactos-2027.json`. Es idempotente: lo que ya existe no se duplica.

## Cómo se decide la zona

`lib/bookingZonas.ts` → `sugerirZona({ ciudad, provincia, pais })`:

1. País distinto de Argentina → **Países**.
2. Provincia "CABA" / "Capital Federal" / "Ciudad Autónoma…" o ciudad que es un barrio porteño → **Capital Federal**.
3. Provincia Buenos Aires (o vacía) y ciudad que es partido o localidad del GBA → **Zona Norte / Sur / Oeste** según tabla.
4. Provincia Buenos Aires y otra ciudad → **Interior de Buenos Aires**.
5. Cualquier otra provincia → **Provincias**.

Los contactos que ya estaban cargados no tienen zona guardada: se muestran con la zona sugerida (etiqueta "zona sugerida" en la tarjeta) y queda fija la primera vez que alguien los edita y guarda.

## Base de datos

Tabla `booking_contacts`, columnas nuevas (todas opcionales, se agregan solas con `ALTER TABLE … ADD COLUMN IF NOT EXISTS` en `ensureBookingSchema`):

`zona, tipo, organismo, cargo, ciudad, web, generos, estado (default 'Sin contactar'; las filas que ya existían quedaron en 'Activo'), fecha_envio, fecha_respuesta, ultima_novedad, fuente, import_key (único)`.

## API

- `GET /api/booking/contacts` → `{ contacts }` (incluye `zonaEfectiva` y `zonaSugerida`).
- `POST /api/booking/contacts`, `PATCH /api/booking/contacts/:id` → cuerpo completo; `PATCH` con `{ soloEstado }` solo cambia el estado.
- `GET /api/booking/contacts/import` → info del lote; `POST` (solo admin) → `{ inserted, skipped }`.

## Datos de origen

`data/booking-contactos-2027.json` sale de la planilla de Google *Contactos Booking VPO · Fiestas, provincias y municipios* (carpeta 02. Booking). Cada fiesta lleva `generos` deducidos de la grilla documentada; las filas marcadas "NO VERIFICADO" en `fuente` hay que confirmarlas antes de escribirles.
