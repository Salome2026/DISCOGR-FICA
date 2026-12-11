import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { getRankingLatest, getLastSyncRun } from "@/lib/db/listeners";

// Roster-wide listener ranking is internal data (every artist's monthly
// listeners, labels, sync history) — it was served without any session
// check (auditoría 2026-12, S-3). getSessionUser() accepts both the web
// cookie and the mobile Bearer token, so apps/mobile keeps working.
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user?.email || !user.roles?.length) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const [ranking, lastRun] = await Promise.all([getRankingLatest(), getLastSyncRun()]);
    return NextResponse.json({ ranking, lastRun });
  } catch (err) {
    return NextResponse.json(
      {
        ranking: [],
        lastRun: null,
        error:
          err instanceof Error
            ? err.message
            : "No se pudo conectar a la base de datos histórica.",
      },
      { status: 200 }
    );
  }
}
