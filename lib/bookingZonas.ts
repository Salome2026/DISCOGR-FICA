// Zonas de la agenda de contactos de Booking. Pedido del módulo: ver los
// contactos por "zona sur, zona norte, zona oeste, interior de Buenos Aires,
// Capital Federal, provincias y países", con los que ya están cargados y los
// que van llegando. La zona se guarda en la fila (editable) y, si está vacía,
// se sugiere a partir de ciudad / provincia / país con las tablas de acá.
// Módulo puro (sin DB ni React) para que lo usen el server y el cliente.

export const ZONAS = [
  { id: "caba", label: "Capital Federal", corto: "CABA" },
  { id: "gba_norte", label: "Zona Norte", corto: "Norte" },
  { id: "gba_sur", label: "Zona Sur", corto: "Sur" },
  { id: "gba_oeste", label: "Zona Oeste", corto: "Oeste" },
  { id: "interior_ba", label: "Interior de Buenos Aires", corto: "Interior BA" },
  { id: "provincias", label: "Provincias", corto: "Provincias" },
  { id: "paises", label: "Países", corto: "Países" },
] as const;

export type ZonaId = (typeof ZONAS)[number]["id"];
export const ZONA_IDS: ZonaId[] = ZONAS.map((z) => z.id);
export const ZONA_LABEL: Record<ZonaId, string> = Object.fromEntries(ZONAS.map((z) => [z.id, z.label])) as Record<ZonaId, string>;

export function isZonaId(v: unknown): v is ZonaId {
  return typeof v === "string" && (ZONA_IDS as string[]).includes(v);
}

export const TIPOS_CONTACTO = [
  "Boliche / venue",
  "Fiesta nacional",
  "Fiesta provincial",
  "Festival privado",
  "Municipio",
  "Provincia",
  "Productora / privado",
  "Otro",
] as const;
export type TipoContacto = (typeof TIPOS_CONTACTO)[number];

// Géneros que programa una fiesta / festival / venue. Se guardan como texto
// "Folklore · Cuarteto" (varios por contacto) para poder filtrar y, sobre
// todo, para que al mirar la agenda se sepa de qué es cada fiesta sin
// mezclar una de cumbia con una de folklore.
export const GENEROS = [
  "Folklore",
  "Cumbia / tropical",
  "Cuarteto",
  "Urbano",
  "Rock",
  "Pop",
  "Tango",
  "Electrónica",
] as const;
export const GENEROS_SEP = " · ";

export function parseGeneros(v: string | null | undefined): string[] {
  return (v ?? "").split(/\s*[·,;|]\s*/).map((g) => g.trim()).filter(Boolean);
}

// Estado del vínculo. "Respondió" y "Activo" pintan la tarjeta de verde: es
// un contacto que contesta. El resto queda en el color normal.
export const ESTADOS_CONTACTO = [
  "Sin contactar",
  "Enviado",
  "Respondió",
  "Activo",
  "No responde",
  "Descartado",
] as const;
export type EstadoContacto = (typeof ESTADOS_CONTACTO)[number];
export const ESTADOS_QUE_RESPONDEN: readonly string[] = ["Respondió", "Activo"];

export function contactoResponde(estado: string | null | undefined): boolean {
  return !!estado && ESTADOS_QUE_RESPONDEN.includes(estado);
}

export function normalizarTexto(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Partidos y localidades del GBA por zona (nombres sin acento, en minúscula).
// Cubre partidos y las localidades grandes que suelen aparecer como "ciudad"
// en un contacto de boliche (Adrogué, Monte Grande, Ramos Mejía...).
const GBA: Record<Exclude<ZonaId, "caba" | "interior_ba" | "provincias" | "paises">, string[]> = {
  gba_norte: [
    "vicente lopez", "olivos", "florida", "munro", "villa martelli", "la lucila", "carapachay", "villa adelina",
    "san isidro", "martinez", "acassuso", "beccar", "boulogne",
    "san fernando", "victoria", "virreyes",
    "tigre", "don torcuato", "general pacheco", "pacheco", "benavidez", "nordelta", "rincon de milberg", "el talar",
    "escobar", "belen de escobar", "garin", "ingeniero maschwitz", "maschwitz", "maquinista savio", "matheu",
    "pilar", "del viso", "presidente derqui", "villa rosa", "manzanares",
    "san martin", "general san martin", "villa ballester", "ballester", "san andres", "villa maipu", "jose leon suarez",
    "tres de febrero", "caseros", "ciudadela", "santos lugares", "saenz peña", "saenz pena", "el palomar", "loma hermosa", "martin coronado",
    "san miguel", "bella vista", "muñiz", "muniz",
    "jose c paz", "jose c. paz",
    "malvinas argentinas", "grand bourg", "los polvorines", "tortuguitas", "villa de mayo", "pablo nogues", "ingeniero pablo nogues",
    "campana", "zarate", "exaltacion de la cruz", "capilla del señor",
  ],
  gba_sur: [
    "avellaneda", "wilde", "sarandi", "dock sud", "gerli", "piñeyro", "pineyro", "villa dominico", "dominico",
    "lanus", "lanus este", "lanus oeste", "remedios de escalada", "valentin alsina", "monte chingolo",
    "lomas de zamora", "banfield", "temperley", "turdera", "llavallol", "villa fiorito", "ingeniero budge", "budge",
    "quilmes", "bernal", "don bosco", "ezpeleta", "san francisco solano", "solano",
    "berazategui", "ranelagh", "hudson", "plátanos", "platanos", "sourigues",
    "florencio varela", "bosques", "zeballos", "ingeniero allan",
    "almirante brown", "adrogue", "burzaco", "glew", "longchamps", "rafael calzada", "claypole", "jose marmol", "ministro rivadavia", "san jose", "malvinas argentinas (brown)",
    "esteban echeverria", "monte grande", "luis guillon", "el jaguel", "canning", "9 de abril",
    "ezeiza", "tristan suarez", "carlos spegazzini", "la union",
    "san vicente", "alejandro korn", "domselaar",
    "presidente peron", "guernica",
    "cañuelas", "canuelas", "maximo paz",
    "la plata", "city bell", "gonnet", "villa elisa", "tolosa", "los hornos", "berisso", "ensenada", "punta lara",
  ],
  gba_oeste: [
    "la matanza", "san justo", "ramos mejia", "lomas del mirador", "villa luzuriaga", "isidro casanova", "laferrere", "gregorio de laferrere",
    "gonzalez catan", "ciudad evita", "aldo bonzi", "tapiales", "villa madero", "la tablada", "rafael castillo", "virrey del pino", "20 de junio",
    "moron", "castelar", "haedo", "el palomar (moron)", "villa sarmiento",
    "hurlingham", "william morris", "villa tesei",
    "ituzaingo", "villa udaondo",
    "merlo", "san antonio de padua", "padua", "libertad", "parque san martin", "mariano acosta", "pontevedra",
    "moreno", "paso del rey", "francisco alvarez", "la reja", "cuartel v", "trujui",
    "general rodriguez",
    "marcos paz",
    "lujan", "open door", "jauregui", "general las heras", "las heras",
  ],
};

const CABA_BARRIOS = [
  "caba", "capital federal", "capital", "ciudad autonoma de buenos aires", "ciudad de buenos aires", "buenos aires capital", "c a b a",
  "palermo", "belgrano", "recoleta", "san telmo", "almagro", "villa crespo", "caballito", "flores", "nuñez", "nunez", "boedo",
  "barracas", "la boca", "constitucion", "microcentro", "centro", "puerto madero", "villa urquiza", "chacarita", "colegiales",
  "saavedra", "mataderos", "liniers", "villa devoto", "devoto", "villa lugano", "lugano", "pompeya", "nueva pompeya", "parque patricios",
  "balvanera", "once", "abasto", "retiro", "monserrat", "san nicolas", "agronomia", "paternal", "la paternal", "villa del parque",
  "villa pueyrredon", "villa ortuzar", "coghlan", "parque chas", "villa general mitre", "villa santa rita", "monte castro", "versalles",
  "villa real", "villa luro", "velez sarsfield", "floresta", "parque avellaneda", "villa soldati", "villa riachuelo", "parque chacabuco",
  "san cristobal", "congreso", "tribunales", "las cañitas", "las canitas", "costanera", "costanera norte", "costanera sur",
];

const PROVINCIA_BA = ["buenos aires", "bs as", "bsas", "pba", "provincia de buenos aires", "gba", "gran buenos aires", "conurbano"];
const PAIS_AR = ["argentina", "arg", "ar", ""];

function buscarGba(ciudad: string): ZonaId | null {
  if (!ciudad) return null;
  for (const [zona, lista] of Object.entries(GBA) as [ZonaId, string[]][]) {
    for (const nombre of lista) {
      if (ciudad === nombre || ciudad.startsWith(nombre + " ") || ciudad.endsWith(" " + nombre) || ciudad.includes(" " + nombre + " ")) {
        return zona;
      }
    }
  }
  return null;
}

function esCaba(texto: string): boolean {
  if (!texto) return false;
  return CABA_BARRIOS.some((b) => texto === b || texto.startsWith(b + " ") || texto.includes(" " + b));
}

/**
 * Sugiere la zona de un contacto a partir de su ciudad / provincia / país.
 * Devuelve null cuando no hay datos suficientes (el usuario la elige a mano).
 */
export function sugerirZona(c: { ciudad?: string | null; provincia?: string | null; pais?: string | null }): ZonaId | null {
  const pais = normalizarTexto(c.pais);
  const provincia = normalizarTexto(c.provincia);
  const ciudad = normalizarTexto(c.ciudad);

  if (pais && !PAIS_AR.includes(pais)) return "paises";
  if (esCaba(provincia)) return "caba";
  if (provincia === "nacion") return "provincias";

  const enBuenosAires = PROVINCIA_BA.includes(provincia);
  if (enBuenosAires || !provincia) {
    if (esCaba(ciudad)) return "caba";
    const gba = buscarGba(ciudad);
    if (gba) return gba;
    if (enBuenosAires) return ciudad ? "interior_ba" : null;
    return null;
  }
  // Cualquier otra provincia argentina.
  return "provincias";
}

export function slugClave(...partes: (string | null | undefined)[]): string {
  return partes.map((p) => normalizarTexto(p).replace(/ /g, "-")).filter(Boolean).join(":");
}
