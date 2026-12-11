import { NextRequest, NextResponse } from "next/server";

// Single guard for every /api/cron/* route. Before this, each route only
// checked the Bearer token *if* CRON_SECRET happened to be set — an
// environment without the variable left the crons callable by anyone
// (auditoría 2026-12, S-4). Now a missing secret is itself a hard failure:
// the route refuses with 503 and says what to configure, instead of
// silently running unauthenticated.
//
// Vercel Cron sends `Authorization: Bearer <CRON_SECRET>` automatically
// when the CRON_SECRET env var exists on the project, so nothing changes
// for the scheduled runs once the variable is set.
export function requireCronSecret(req: NextRequest): NextResponse | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET no está configurado — el cron queda deshabilitado hasta definirlo." },
      { status: 503 }
    );
  }
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  return null;
}
