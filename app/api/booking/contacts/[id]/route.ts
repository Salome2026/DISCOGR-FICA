import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { hasPermission, type SessionUser } from "@/lib/permissions";
import { updateContact, deleteContact, setContactEstado } from "@/lib/db/booking";
import { parseContactBody } from "@/lib/bookingContactInput";
import { ESTADOS_CONTACTO } from "@/lib/bookingZonas";

async function sessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user?.email) return null;
  return session.user as unknown as SessionUser;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await sessionUser();
  if (!user || !hasPermission(user, "editar_booking")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const { id } = await params;
  const body = (await req.json()) as Record<string, unknown>;

  // Cambio rápido de estado desde la tarjeta: { soloEstado: "Respondió" }.
  if (typeof body.soloEstado === "string") {
    if (!(ESTADOS_CONTACTO as readonly string[]).includes(body.soloEstado)) {
      return NextResponse.json({ error: "Estado inválido." }, { status: 400 });
    }
    const contact = await setContactEstado(id, body.soloEstado, user.email);
    if (!contact) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
    return NextResponse.json({ contact });
  }

  const parsed = parseContactBody(body, user.email);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const contact = await updateContact(id, parsed.input);
  if (!contact) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
  return NextResponse.json({ contact });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await sessionUser();
  if (!user || !hasPermission(user, "editar_booking")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const { id } = await params;
  await deleteContact(id, user.email);
  return NextResponse.json({ ok: true });
}
