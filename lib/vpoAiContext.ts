import { listAllArtists, type Artist } from "@/lib/db/artists";
import { getArtistCatalogHistory } from "@/lib/db/catalog";
import { listReleasesForArtist } from "@/lib/db/releases";
import { withTimeout } from "@/lib/withTimeout";

// Contexto de la plataforma para VPO AI: si la pregunta (o la conversación
// reciente) menciona a una artista cargada en VPO, se le pasan al modelo
// sus datos reales —ficha, catálogo y lanzamientos en PM— para que la
// estrategia o la respuesta sea sobre ESA artista y no genérica. Solo
// lectura; todo con tope de tiempo para no demorar la primera palabra.

const ARTISTS_TTL_MS = 60_000;
const LOOKUP_TIMEOUT_MS = 1200;
let artistsCache: { at: number; list: Artist[] } | null = null;

function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function cachedArtists(): Promise<Artist[]> {
  if (artistsCache && Date.now() - artistsCache.at < ARTISTS_TTL_MS) return artistsCache.list;
  const list = (await withTimeout(listAllArtists(), LOOKUP_TIMEOUT_MS)) ?? [];
  if (list.length) artistsCache = { at: Date.now(), list };
  return list;
}

export function findMentionedArtists(texts: string[], artists: Artist[], max = 2): Artist[] {
  const hay = " " + texts.map(normalize).join(" ") + " ";
  const hits = artists.filter((a) => {
    const names = [a.name, ...a.aliases].map(normalize).filter((n) => n.length >= 3);
    return names.some((n) => hay.includes(" " + n + " "));
  });
  // Nombres más largos primero: "Jacinta Pérez" antes que "Jacinta".
  hits.sort((a, b) => b.name.length - a.name.length);
  return hits.slice(0, max);
}

function line(label: string, v: unknown): string {
  return v == null || v === "" ? "" : ` — ${label}: ${String(v)}`;
}

export async function buildPlatformContext(texts: string[]): Promise<string | null> {
  const clean = texts.filter((t) => t && t.trim());
  if (!clean.length) return null;
  let artists: Artist[];
  try {
    artists = await cachedArtists();
  } catch {
    return null;
  }
  const mentioned = findMentionedArtists(clean, artists);
  if (!mentioned.length) return null;

  const parts: string[] = [];
  for (const a of mentioned) {
    const [history, releases] = await Promise.all([
      withTimeout(getArtistCatalogHistory(a.name, 12), LOOKUP_TIMEOUT_MS),
      withTimeout(listReleasesForArtist(a.name), LOOKUP_TIMEOUT_MS),
    ]);
    const head =
      `Artista: ${a.name}` +
      line("sello", a.sello) +
      line("género", a.genero) +
      line("estado", a.estadoGeneral) +
      line("Instagram", a.instagram) +
      line("TikTok", a.tiktok) +
      line("YouTube", a.youtube) +
      line("Spotify", a.spotify) +
      line("notas", a.notas);
    const cat = (history ?? []).map(
      (t) =>
        `  · "${t.track}"${t.album ? ` (${t.album})` : ""}${t.release_date ? `, ${t.release_date}` : ""}${t.company ? `, distribuye ${t.company}` : ""}${t.genero ? `, ${t.genero}` : ""}${t.participants?.length > 1 ? `, con ${t.participants.filter((p) => p !== a.name).join(", ")}` : ""}`
    );
    const rel = ((releases ?? []) as Record<string, unknown>[]).slice(0, 10).map((r) => {
      const fecha = r.fecha_lanzamiento ? new Date(String(r.fecha_lanzamiento)).toISOString().slice(0, 10) : null;
      return `  · "${r.fonograma_nombre}"${r.group_nombre ? ` (${r.group_tipo ?? "grupo"} ${r.group_nombre})` : ""} — estado ${r.estado}${fecha ? `, fecha ${fecha}` : ""}${r.distribuidora ? `, ${r.distribuidora}` : ""}${r.sello ? `, sello ${r.sello}` : ""}`;
    });
    parts.push(
      [head, cat.length ? `Catálogo publicado (más reciente primero):\n${cat.join("\n")}` : "Catálogo publicado: sin temas cargados.", rel.length ? `Lanzamientos en el módulo PM:\n${rel.join("\n")}` : "Lanzamientos en PM: ninguno cargado."].join("\n")
    );
  }
  return parts.join("\n\n");
}
