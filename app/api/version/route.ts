import { NextResponse } from "next/server";
import { DEPLOYMENT_ID } from "@/lib/deploymentId";

export const dynamic = "force-dynamic";

// Identificador del deploy que está sirviendo ahora mismo. Lo consulta
// app/components/AutoUpdate.tsx desde cada pantalla abierta para darse
// cuenta de que salió una versión nueva y recargarse sola.
export async function GET() {
  return NextResponse.json(
    { id: DEPLOYMENT_ID },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
