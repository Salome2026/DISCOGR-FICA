import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { hasPermission, type SessionUser } from "@/lib/permissions";
import { importContacts, type ImportContact } from "@/lib/db/booking";
import { isZonaId, sugerirZona } from "@/lib/bookingZonas";
import contactos2027 from "@/data/booking-contactos-2027.json";

// Importación del relevamiento de fiestas nacionales, organismos provinciales
// y municipios (data/booking-contactos-2027.json). Solo admin y solo a pedido
// (botón en la agenda): es la única vía por la que esos datos entran a la DB.
// Idempotente por import_key, así se puede volver a apretar sin duplicar.

export const LOTE_ID = "fiestas-2027";

type Fila = (typeof contactos2027)["contactos"][number];

function filaAContacto(f: Fila): ImportContact {
  const zona = isZonaId(f.zona) ? f.zona : sugerirZona({ ciudad: f.ciudad, provincia: f.provincia, pais: f.pais });
  return {
    nombre: f.nombre,
    apellido: null,
    venueNombre: f.venueNombre || null,
    telefono: f.telefono || null,
    whatsapp: null,
    instagram: f.instagram || null,
    email: f.email || null,
    observaciones: f.observaciones || null,
    provincia: f.provincia || null,
    pais: f.pais || null,
    ciudad: f.ciudad || null,
    zona,
    tipo: f.tipo || null,
    organismo: f.organismo || null,
    cargo: f.cargo || null,
    web: f.web || null,
    generos: f.generos && f.generos !== "Sin dato" ? f.generos : null,
    estado: f.estado || "Sin contactar",
    fechaEnvio: null,
    fechaRespuesta: null,
    ultimaNovedad: null,
    fuente: f.fuente || null,
    importKey: f.importKey,
  };
}

export async function GET() {
  const user = await sessionUser();
  if (!user || !hasPermission(user, "ver_booking")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  return NextResponse.json({
    lote: LOTE_ID,
    titulo: contactos2027.titulo,
    total: contactos2027.contactos.length,
    puedeImportar: user.roles.includes("admin"),
  });
}

export async function POST() {
  const user = await sessionUser();
  if (!user || !user.roles.includes("admin")) {
    return NextResponse.json({ error: "Solo la cuenta admin puede importar contactos." }, { status: 403 });
  }
  const items = contactos2027.contactos.map(filaAContacto);
  const result = await importContacts(items, user.email);
  console.log(`[booking] import ${LOTE_ID} por ${user.email}: insertados=${result.inserted} ya_existian=${result.skipped}`);
  return NextResponse.json({ lote: LOTE_ID, total: items.length, ...result });
}

async function sessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user?.email) return null;
  return session.user as unknown as SessionUser;
}
