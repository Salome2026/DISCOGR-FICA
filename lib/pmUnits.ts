// Ids de "unidades" (streaming, sello) asignables a un PM desde Management
// (app/panel/management/asignaciones/page.tsx). Comparten tabla y workspace
// con los artistas reales pero nunca deben entrar a `artists`
// (ver upsertAssignment en lib/db/pmArtistAssignments.ts).
export const UNIT_ID_PREFIX = "unidad-";

export function isUnitId(artistId: string): boolean {
  return artistId.startsWith(UNIT_ID_PREFIX);
}

export function streamingUnitId(name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${UNIT_ID_PREFIX}streaming-${slug}`;
}

