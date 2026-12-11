import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { hasPermission } from "@/lib/permissions";
import { createRelease, listReleases } from "@/lib/notion";

// Both handlers were reachable without a session (auditoría 2026-12, S-1):
// anyone could list the Notion "acuerdos" database or create pages in it.
// Reading now requires a logged-in user with at least one module; writing
// requires the same permission the rest of the acuerdos flow uses.
async function requireUser(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user?.email || !user.roles?.length) return null;
  return user;
}

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  try {
    const releases = await listReleases();
    return NextResponse.json({ releases });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error desconocido" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const user = await requireUser(request);
  if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (!hasPermission(user, "editar_acuerdos")) {
    return NextResponse.json({ error: "No tenés permiso para crear acuerdos." }, { status: 403 });
  }

  try {
    const body = await request.json();
    const nombre = typeof body.nombre === "string" ? body.nombre.trim() : "";

    if (!nombre) {
      return NextResponse.json(
        { error: "El nombre del acuerdo es obligatorio." },
        { status: 400 }
      );
    }

    const page = await createRelease({
      nombre,
      compania: body.compania,
      prioridad: body.prioridad,
      comentario: body.comentario,
    });

    return NextResponse.json({ page }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error desconocido" },
      { status: 500 }
    );
  }
}
