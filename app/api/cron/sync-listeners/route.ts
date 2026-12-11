import { NextRequest, NextResponse } from "next/server";
import { requireCronSecret } from "@/lib/cronAuth";
import { getRosterArtistEntries } from "@/lib/roster";
import { chartmetricConfigured, searchArtist, getArtistSpotifyStats } from "@/lib/chartmetric";
import { upsertDailyRecord, startSyncRun, finishSyncRun } from "@/lib/db/listeners";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;

  if (!chartmetricConfigured()) {
    return NextResponse.json(
      {
        status: "pending",
        message:
          "CHARTMETRIC_REFRESH_TOKEN no está configurado todavía — sync no ejecutado, no se escribió ningún dato.",
      },
      { status: 200 }
    );
  }

  const runId = await startSyncRun();
  let ok = 0;
  let failed = 0;
  const errors: string[] = [];
  const measuredAt = today();

  const roster = await getRosterArtistEntries();
  for (const { name: artistName, sello } of roster) {
    try {
      const match = await searchArtist(artistName);
      if (!match) {
        failed++;
        errors.push(`${artistName}: no encontrado en Chartmetric`);
        continue;
      }
      const stats = await getArtistSpotifyStats(match.chartmetricId);
      await upsertDailyRecord({
        artistId: String(match.chartmetricId),
        artistName,
        spotifyId: match.spotifyId,
        sello,
        measuredAt,
        monthlyListeners: stats.monthlyListeners,
        followers: stats.followers,
        monthlyListenersRank: stats.monthlyListenersRank,
        artistRank: stats.artistRank,
        imageUrl: stats.imageUrl,
        source: "chartmetric",
      });
      ok++;
    } catch (err) {
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${artistName}: ${msg}`);
    }
  }

  await finishSyncRun(runId, ok, failed, errors.slice(0, 50).join(" | "));

  return NextResponse.json({ status: "done", ok, failed, errors: errors.slice(0, 20) });
}
