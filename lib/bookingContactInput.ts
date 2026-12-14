import { ESTADOS_CONTACTO, isZonaId, type ZonaId } from "@/lib/bookingZonas";
import type { NewContact } from "@/lib/db/booking";

// Un único lugar que valida/normaliza el cuerpo de POST y PATCH de
// /api/booking/contacts: strings vacíos → null, zona y estado contra sus
// listas. Devuelve un mensaje de error en español si algo no cierra.
export function parseContactBody(body: unknown, createdBy: string): { input: NewContact } | { error: string } {
  if (!body || typeof body !== "object") return { error: "Cuerpo inválido." };
  const b = body as Record<string, unknown>;
  const s = (k: string, max = 2000): string | null => {
    const v = b[k];
    if (v === null || v === undefined) return null;
    const t = String(v).trim();
    return t ? t.slice(0, max) : null;
  };
  const nombre = s("nombre", 200);
  if (!nombre) return { error: "El nombre es obligatorio." };

  let zona: ZonaId | null = null;
  if (b.zona !== null && b.zona !== undefined && b.zona !== "") {
    if (!isZonaId(b.zona)) return { error: "Zona inválida." };
    zona = b.zona;
  }
  const estado = s("estado", 40) ?? "Sin contactar";
  if (!(ESTADOS_CONTACTO as readonly string[]).includes(estado)) return { error: "Estado inválido." };

  return {
    input: {
      nombre,
      apellido: s("apellido", 200),
      venueNombre: s("venueNombre", 300),
      telefono: s("telefono", 300),
      whatsapp: s("whatsapp", 300),
      instagram: s("instagram", 300),
      email: s("email", 300),
      observaciones: s("observaciones", 4000),
      provincia: s("provincia", 120),
      pais: s("pais", 120),
      ciudad: s("ciudad", 160),
      zona,
      tipo: s("tipo", 60),
      organismo: s("organismo", 300),
      cargo: s("cargo", 200),
      web: s("web", 500),
      generos: s("generos", 300),
      estado,
      fechaEnvio: s("fechaEnvio", 20),
      fechaRespuesta: s("fechaRespuesta", 20),
      ultimaNovedad: s("ultimaNovedad", 1000),
      fuente: s("fuente", 1500),
      createdBy,
    },
  };
}
