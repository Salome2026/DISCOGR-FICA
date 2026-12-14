"use client";

import { useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import {
  ZONAS,
  ZONA_LABEL,
  TIPOS_CONTACTO,
  ESTADOS_CONTACTO,
  GENEROS,
  GENEROS_SEP,
  parseGeneros,
  contactoResponde,
  sugerirZona,
  type ZonaId,
} from "@/lib/bookingZonas";

// Espejo del tipo del server (lib/db/booking.ts) tal como viaja por JSON.
type BookingContact = {
  id: string;
  nombre: string;
  apellido: string | null;
  venueNombre: string | null;
  telefono: string | null;
  whatsapp: string | null;
  instagram: string | null;
  email: string | null;
  observaciones: string | null;
  provincia: string | null;
  pais: string | null;
  ciudad: string | null;
  zona: ZonaId | null;
  zonaEfectiva: ZonaId | null;
  zonaSugerida: boolean;
  tipo: string | null;
  organismo: string | null;
  cargo: string | null;
  web: string | null;
  generos: string | null;
  estado: string;
  fechaEnvio: string | null;
  fechaRespuesta: string | null;
  ultimaNovedad: string | null;
  fuente: string | null;
  importKey: string | null;
};

const SIN_ZONA = "sin_zona";
const SIN_DATO = "Sin dato";
type ZonaFiltro = ZonaId | typeof SIN_ZONA | null;

// Dentro de cada zona, el subgrupo que tiene sentido: en Provincias la
// provincia, en Países el país, en el resto la ciudad/partido.
function subgrupoDe(c: BookingContact): string {
  const z = c.zonaEfectiva;
  if (z === "provincias") return c.provincia?.trim() || SIN_DATO;
  if (z === "paises") return c.pais?.trim() || SIN_DATO;
  return c.ciudad?.trim() || c.provincia?.trim() || SIN_DATO;
}

function tituloDe(c: BookingContact): string {
  if (c.organismo) return c.organismo;
  return `${c.nombre} ${c.apellido ?? ""}`.trim();
}

function personaDe(c: BookingContact): string | null {
  if (!c.organismo) return null;
  const persona = `${c.nombre} ${c.apellido ?? ""}`.trim();
  if (!persona || persona === c.organismo) return c.cargo || null;
  return c.cargo ? `${persona} · ${c.cargo}` : persona;
}

function ordenarGrupos(entries: [string, number][]): [string, number][] {
  return entries.sort(([a], [b]) => {
    if (a === SIN_DATO) return 1;
    if (b === SIN_DATO) return -1;
    return a.localeCompare(b, "es");
  });
}

export default function ContactsPanel() {
  const { data: session } = useSession();
  const roles = (session?.user as { roles?: string[] } | undefined)?.roles ?? [];
  const esAdmin = roles.includes("admin");

  const [contacts, setContacts] = useState<BookingContact[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<BookingContact | "new" | null>(null);
  const [zonaFilter, setZonaFilter] = useState<ZonaFiltro>(null);
  const [subFilter, setSubFilter] = useState<string | null>(null);
  const [tipoFilter, setTipoFilter] = useState<string>("");
  const [estadoFilter, setEstadoFilter] = useState<string>("");
  const [generoFilter, setGeneroFilter] = useState<string>("");
  const [soloResponden, setSoloResponden] = useState(false);
  const [importInfo, setImportInfo] = useState<{ total: number; titulo: string } | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  function reload() {
    fetch("/api/booking/contacts")
      .then((r) => r.json())
      .then((d) => {
        if (d.error) setError(d.error);
        else setContacts(d.contacts);
      })
      .catch((e) => setError(String(e)));
  }

  useEffect(reload, []);

  useEffect(() => {
    if (!esAdmin) return;
    fetch("/api/booking/contacts/import")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && d.puedeImportar) setImportInfo({ total: d.total, titulo: d.titulo });
      })
      .catch(() => {});
  }, [esAdmin]);

  // 1) Texto + tipo + estado. Las fichas de zona se calculan sobre este set,
  // así los números de cada zona acompañan la búsqueda.
  const filtered = useMemo(() => {
    if (!contacts) return [];
    const q = query.trim().toLowerCase();
    return contacts.filter((c) => {
      if (tipoFilter && (c.tipo ?? "") !== tipoFilter) return false;
      if (estadoFilter && c.estado !== estadoFilter) return false;
      if (generoFilter && !parseGeneros(c.generos).includes(generoFilter)) return false;
      if (soloResponden && !contactoResponde(c.estado)) return false;
      if (!q) return true;
      return [c.nombre, c.apellido, c.organismo, c.venueNombre, c.cargo, c.generos, c.telefono, c.whatsapp, c.instagram, c.email, c.web, c.ciudad, c.provincia, c.pais, c.observaciones, c.ultimaNovedad]
        .filter(Boolean)
        .some((f) => (f as string).toLowerCase().includes(q));
    });
  }, [contacts, query, tipoFilter, estadoFilter, generoFilter, soloResponden]);

  const zonaCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of filtered) {
      const k = c.zonaEfectiva ?? SIN_ZONA;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts;
  }, [filtered]);

  // 2) Zona.
  const zonaFiltered = useMemo(() => {
    if (!zonaFilter) return filtered;
    return filtered.filter((c) => (c.zonaEfectiva ?? SIN_ZONA) === zonaFilter);
  }, [filtered, zonaFilter]);

  const subOptions = useMemo(() => {
    if (!zonaFilter || zonaFilter === SIN_ZONA) return [];
    const counts = new Map<string, number>();
    for (const c of zonaFiltered) {
      const k = subgrupoDe(c);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return ordenarGrupos([...counts.entries()]);
  }, [zonaFiltered, zonaFilter]);

  // 3) Subgrupo (provincia / país / ciudad).
  const visible = useMemo(() => {
    if (!subFilter) return zonaFiltered;
    return zonaFiltered.filter((c) => subgrupoDe(c) === subFilter);
  }, [zonaFiltered, subFilter]);

  function selectZona(z: ZonaFiltro) {
    setZonaFilter(z);
    setSubFilter(null);
  }

  // Agrupado zona → subgrupo, en el orden fijo de ZONAS (CABA, Norte, Sur,
  // Oeste, Interior, Provincias, Países) y "Sin zona" al final.
  const grouped = useMemo(() => {
    const byZona = new Map<string, Map<string, BookingContact[]>>();
    for (const c of visible) {
      const z = c.zonaEfectiva ?? SIN_ZONA;
      const sub = subgrupoDe(c);
      if (!byZona.has(z)) byZona.set(z, new Map());
      const bySub = byZona.get(z)!;
      if (!bySub.has(sub)) bySub.set(sub, []);
      bySub.get(sub)!.push(c);
    }
    const orden: string[] = [...ZONAS.map((z) => z.id), SIN_ZONA];
    return orden
      .filter((z) => byZona.has(z))
      .map((z) => {
        const bySub = byZona.get(z)!;
        const subs = ordenarGrupos([...bySub.keys()].map((k) => [k, bySub.get(k)!.length] as [string, number])).map(
          ([k]) => [k, bySub.get(k)!.sort((a, b) => tituloDe(a).localeCompare(tituloDe(b), "es"))] as [string, BookingContact[]]
        );
        return { zona: z, label: z === SIN_ZONA ? "Sin zona asignada" : ZONA_LABEL[z as ZonaId], subs };
      });
  }, [visible]);

  const totalResponden = useMemo(() => (contacts ?? []).filter((c) => contactoResponde(c.estado)).length, [contacts]);

  async function cambiarEstado(c: BookingContact, estado: string) {
    // Optimista: la tarjeta cambia de color al instante y se confirma con la
    // respuesta del server (o se vuelve atrás si falla).
    setContacts((prev) => prev?.map((x) => (x.id === c.id ? { ...x, estado } : x)) ?? prev);
    try {
      const res = await fetch(`/api/booking/contacts/${encodeURIComponent(c.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ soloEstado: estado }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo cambiar el estado.");
      setContacts((prev) => prev?.map((x) => (x.id === c.id ? data.contact : x)) ?? prev);
    } catch (e) {
      setContacts((prev) => prev?.map((x) => (x.id === c.id ? c : x)) ?? prev);
      alert(String(e instanceof Error ? e.message : e));
    }
  }

  async function importar() {
    if (!importInfo) return;
    if (!confirm(`Se van a cargar ${importInfo.total} contactos (${importInfo.titulo}) en la agenda. Los que ya existan no se duplican. ¿Continuar?`)) return;
    setImporting(true);
    setImportMsg(null);
    try {
      const res = await fetch("/api/booking/contacts/import", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo importar.");
      setImportMsg(`Importados: ${data.inserted}. Ya estaban: ${data.skipped}.`);
      reload();
    } catch (e) {
      setImportMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="card bkct-card">
      <style>{`
        .bkct-card { display: flex; flex-direction: column; gap: 1rem; }
        .bkct-header { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
        .bkct-title { font-size: 20px; font-weight: 700; letter-spacing: -.01em; }
        .bkct-sub { font-size: 12.5px; color: var(--text-3); margin-top: 4px; }
        .bkct-toolbar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
        .bkct-search { flex: 1; min-width: 220px; background: var(--bg-2); border: 1px solid var(--line-soft); border-radius: 8px; padding: 9px 12px; color: var(--text-1); font-size: 13.5px; font-family: inherit; }
        .bkct-select { background: var(--bg-2); border: 1px solid var(--line-soft); border-radius: 8px; padding: 8px 10px; color: var(--text-1); font-size: 13px; font-family: inherit; }
        .bkct-toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-2); cursor: pointer; white-space: nowrap; }
        .bkct-new-btn { background: var(--accent-gradient); border: none; border-radius: 8px; padding: 9px 16px; color: var(--accent-ink); font-weight: 700; cursor: pointer; font-size: 13px; }
        .bkct-import-btn { background: transparent; border: 1px dashed var(--line-soft); border-radius: 8px; padding: 8px 12px; color: var(--text-2); cursor: pointer; font-size: 12.5px; }
        .bkct-import-btn:hover { border-color: var(--accent-color-glow); color: var(--text-1); }
        .bkct-import-btn:disabled { opacity: .5; cursor: default; }
        .bkct-zonas { display: flex; gap: 8px; flex-wrap: wrap; }
        .bkct-zona { background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: var(--radius-pill); padding: 8px 15px; font-size: 13px; font-weight: 600; color: var(--text-2); cursor: pointer; }
        .bkct-zona:hover { color: var(--text-1); border-color: var(--accent-color-glow); }
        .bkct-zona.active { background: var(--accent-glass-bg); color: var(--text-1); border-color: var(--accent-color-glow); }
        .bkct-zona.empty { opacity: .45; }
        .bkct-zona .n { color: var(--text-3); margin-left: 5px; font-weight: 500; }
        .bkct-zona.active .n { color: inherit; opacity: .75; }
        .bkct-chip-row { display: flex; gap: 8px; flex-wrap: wrap; }
        .bkct-chip { background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: var(--radius-pill); padding: 5px 12px; font-size: 12px; font-weight: 600; color: var(--text-2); cursor: pointer; }
        .bkct-chip:hover { color: var(--text-1); border-color: var(--accent-color-glow); }
        .bkct-chip.active { background: var(--accent-glass-bg); color: var(--text-1); border-color: var(--accent-color-glow); }
        .bkct-chip .n { color: var(--text-3); margin-left: 4px; }
        .bkct-groups { display: flex; flex-direction: column; gap: 1.8rem; }
        .bkct-zona-group { display: flex; flex-direction: column; gap: 1rem; }
        .bkct-zona-title { font-size: 16px; font-weight: 700; letter-spacing: -.01em; padding-bottom: 8px; border-bottom: 1px solid var(--glass-border); }
        .bkct-zona-title .count { color: var(--text-3); font-weight: 500; font-size: 13px; margin-left: 6px; }
        .bkct-sub-group { display: flex; flex-direction: column; gap: 10px; }
        .bkct-sub-title { font-size: 12px; color: var(--text-2); font-weight: 600; text-transform: uppercase; letter-spacing: .06em; }
        .bkct-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 14px; }
        .bkct-item { display: flex; flex-direction: column; gap: 6px; background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: var(--radius-lg); padding: 1.1rem; position: relative; }
        .bkct-item.responde { background: rgba(46, 204, 113, 0.14); border-color: rgba(46, 204, 113, 0.55); }
        .bkct-item.responde .bkct-estado { background: rgba(46, 204, 113, 0.28); color: #1f7a45; }
        .bkct-top { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
        .bkct-name { font-size: 15px; font-weight: 700; line-height: 1.25; }
        .bkct-tipo { font-size: 11px; color: var(--text-3); text-transform: uppercase; letter-spacing: .06em; font-weight: 600; }
        .bkct-persona, .bkct-venue { font-size: 13px; color: var(--text-2); font-weight: 500; }
        .bkct-lugar { font-size: 12.5px; color: var(--text-3); }
        .bkct-generos { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 2px; }
        .bkct-genero { font-size: 10.5px; font-weight: 600; letter-spacing: .03em; padding: 2px 8px; border-radius: var(--radius-pill); background: var(--accent-glass-bg); color: var(--text-2); border: 1px solid var(--glass-border); }
        .bkct-genero-check { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; color: var(--text-2); cursor: pointer; margin-right: 10px; }
        .bkct-meta { font-size: 12.5px; color: var(--text-2); display: flex; flex-direction: column; gap: 2px; margin-top: 4px; word-break: break-word; }
        .bkct-meta a { color: inherit; text-decoration: none; }
        .bkct-meta a:hover { text-decoration: underline; }
        .bkct-novedad { font-size: 12px; color: var(--text-3); font-style: italic; margin-top: 2px; }
        .bkct-estado { appearance: none; -webkit-appearance: none; background: var(--bg-2); border: 1px solid var(--line-soft); border-radius: var(--radius-pill); padding: 4px 10px; font-size: 11.5px; font-weight: 600; color: var(--text-2); cursor: pointer; font-family: inherit; }
        .bkct-actions { display: flex; gap: 8px; align-items: center; margin-top: 6px; flex-wrap: wrap; }
        .bkct-edit-btn { background: transparent; border: 1px solid var(--line-soft); border-radius: 8px; padding: 6px 12px; color: var(--text-2); cursor: pointer; font-size: 12px; }
        .bkct-edit-btn:hover { border-color: var(--accent-color-glow); color: var(--text-1); }
        .bkct-empty { color: var(--text-3); font-size: 13.5px; padding: 1.5rem 0; text-align: center; }
        .bkct-msg { font-size: 12.5px; color: var(--text-2); }

        .bkct-modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.55); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); z-index: 100; display: flex; align-items: center; justify-content: center; padding: 2rem; overflow-y: auto; }
        .bkct-modal { background: var(--glass-bg-strong); backdrop-filter: blur(40px) saturate(1.7); -webkit-backdrop-filter: blur(40px) saturate(1.7); color: var(--text-1); border-radius: 16px; border: 1px solid var(--glass-border); box-shadow: var(--shadow-glass-lg); width: 100%; max-width: 620px; max-height: calc(100vh - 4rem); overflow-y: auto; padding: 1.6rem; display: flex; flex-direction: column; gap: 12px; }
        .bkct-modal h2 { font-size: 18px; font-weight: 700; margin: 0; }
        .bkct-modal-section { font-size: 11px; color: var(--text-3); text-transform: uppercase; letter-spacing: .07em; font-weight: 600; margin-top: 6px; }
        .bkct-field { display: flex; flex-direction: column; gap: 6px; }
        .bkct-field label { font-size: 12px; color: var(--text-3); }
        .bkct-field input, .bkct-field textarea, .bkct-field select { background: var(--bg-2); border: 1px solid var(--line-soft); border-radius: 8px; padding: 9px 11px; color: var(--text-1); font-size: 13.5px; font-family: inherit; }
        .bkct-field-row { display: flex; gap: 10px; }
        .bkct-field-row .bkct-field { flex: 1; min-width: 0; }
        .bkct-hint { font-size: 11.5px; color: var(--text-3); }
        .bkct-modal-actions { display: flex; justify-content: space-between; gap: 10px; margin-top: 4px; }
        .bkct-btn-primary { background: var(--accent-gradient); border: none; border-radius: 8px; padding: 9px 16px; color: var(--accent-ink); font-weight: 700; cursor: pointer; font-size: 13px; }
        .bkct-btn-ghost { background: transparent; border: 1px solid var(--line-soft); border-radius: 8px; padding: 9px 14px; color: var(--text-2); cursor: pointer; font-size: 13px; }
        .bkct-btn-danger { background: transparent; border: 1px solid var(--crit); border-radius: 8px; padding: 9px 14px; color: var(--crit-ink); cursor: pointer; font-size: 13px; }
        @media (max-width: 640px) { .bkct-field-row { flex-direction: column; } }
      `}</style>

      <div className="bkct-header">
        <div>
          <div className="card-label">Agenda de contactos</div>
          <div className="bkct-title">Boliches, fiestas, municipios y provincias</div>
          {contacts && (
            <div className="bkct-sub">
              {contacts.length} contactos · {totalResponden} responden (en verde)
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          {importInfo && (
            <button className="bkct-import-btn" onClick={importar} disabled={importing} title={importInfo.titulo}>
              {importing ? "Importando..." : `Importar fiestas y municipios 2027 (${importInfo.total})`}
            </button>
          )}
          <button className="bkct-new-btn" onClick={() => setEditing("new")}>+ Nuevo contacto</button>
        </div>
      </div>
      {importMsg && <div className="bkct-msg">{importMsg}</div>}

      <div className="bkct-toolbar">
        <input
          className="bkct-search"
          type="text"
          placeholder="Buscar por nombre, organismo, ciudad, teléfono, Instagram o email..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select className="bkct-select" value={tipoFilter} onChange={(e) => setTipoFilter(e.target.value)} aria-label="Tipo">
          <option value="">Todos los tipos</option>
          {TIPOS_CONTACTO.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="bkct-select" value={estadoFilter} onChange={(e) => setEstadoFilter(e.target.value)} aria-label="Estado">
          <option value="">Todos los estados</option>
          {ESTADOS_CONTACTO.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="bkct-select" value={generoFilter} onChange={(e) => setGeneroFilter(e.target.value)} aria-label="Género">
          <option value="">Todos los géneros</option>
          {GENEROS.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <label className="bkct-toggle">
          <input type="checkbox" checked={soloResponden} onChange={(e) => setSoloResponden(e.target.checked)} />
          Solo los que responden
        </label>
      </div>

      <div className="bkct-zonas" role="tablist" aria-label="Zonas">
        <button className={`bkct-zona${!zonaFilter ? " active" : ""}`} onClick={() => selectZona(null)}>
          Todas<span className="n">{filtered.length}</span>
        </button>
        {ZONAS.map((z) => {
          const n = zonaCounts.get(z.id) ?? 0;
          return (
            <button key={z.id} className={`bkct-zona${zonaFilter === z.id ? " active" : ""}${n === 0 ? " empty" : ""}`} onClick={() => selectZona(z.id)}>
              {z.label}<span className="n">{n}</span>
            </button>
          );
        })}
        {(zonaCounts.get(SIN_ZONA) ?? 0) > 0 && (
          <button className={`bkct-zona${zonaFilter === SIN_ZONA ? " active" : ""}`} onClick={() => selectZona(SIN_ZONA)}>
            Sin zona<span className="n">{zonaCounts.get(SIN_ZONA)}</span>
          </button>
        )}
      </div>

      {zonaFilter && subOptions.length > 1 && (
        <div className="bkct-chip-row">
          <button className={`bkct-chip${!subFilter ? " active" : ""}`} onClick={() => setSubFilter(null)}>
            {zonaFilter === "provincias" ? "Todas las provincias" : zonaFilter === "paises" ? "Todos los países" : "Todas las ciudades"}
            <span className="n">({zonaFiltered.length})</span>
          </button>
          {subOptions.map(([k, n]) => (
            <button key={k} className={`bkct-chip${subFilter === k ? " active" : ""}`} onClick={() => setSubFilter(k)}>
              {k}<span className="n">({n})</span>
            </button>
          ))}
        </div>
      )}

      {error && <p className="bkct-empty">Error: {error}</p>}
      {contacts === null && !error && <p className="bkct-empty">Cargando contactos...</p>}
      {contacts !== null && contacts.length === 0 && <p className="bkct-empty">No hay contactos todavía.</p>}
      {contacts !== null && contacts.length > 0 && visible.length === 0 && (
        <p className="bkct-empty">Ningún contacto coincide con la búsqueda o los filtros.</p>
      )}

      {visible.length > 0 && (
        <div className="bkct-groups">
          {grouped.map(({ zona, label, subs }) => {
            const total = subs.reduce((n, [, list]) => n + list.length, 0);
            return (
              <div key={zona} className="bkct-zona-group">
                <div className="bkct-zona-title">{label}<span className="count">({total})</span></div>
                {subs.map(([sub, list]) => (
                  <div key={sub} className="bkct-sub-group">
                    {(subs.length > 1 || sub !== SIN_DATO) && <div className="bkct-sub-title">{sub}</div>}
                    <div className="bkct-grid">
                      {list.map((c) => (
                        <ContactCard key={c.id} c={c} onEdit={() => setEditing(c)} onEstado={(e) => cambiarEstado(c, e)} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <ContactModal
          contact={editing === "new" ? null : editing}
          zonaInicial={editing === "new" && zonaFilter && zonaFilter !== SIN_ZONA ? zonaFilter : null}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </div>
  );
}

function ContactCard({ c, onEdit, onEstado }: { c: BookingContact; onEdit: () => void; onEstado: (estado: string) => void }) {
  const responde = contactoResponde(c.estado);
  const persona = personaDe(c);
  const generos = parseGeneros(c.generos);
  const lugar = [c.ciudad, c.provincia, c.pais].filter(Boolean).join(" · ");
  const ig = c.instagram ? c.instagram.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/$/, "") : null;
  return (
    <div className={`bkct-item${responde ? " responde" : ""}`}>
      <div className="bkct-top">
        <div>
          {c.tipo && <div className="bkct-tipo">{c.tipo}</div>}
          <div className="bkct-name">{tituloDe(c)}</div>
        </div>
        <select
          className="bkct-estado"
          value={c.estado}
          onChange={(e) => onEstado(e.target.value)}
          title="Estado del contacto"
          aria-label="Estado"
        >
          {ESTADOS_CONTACTO.map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
      </div>
      {persona && <div className="bkct-persona">{persona}</div>}
      {c.venueNombre && <div className="bkct-venue">{c.venueNombre}</div>}
      {lugar && <div className="bkct-lugar">{lugar}</div>}
      {generos.length > 0 && (
        <div className="bkct-generos" title="Géneros que programa">
          {generos.map((g) => <span key={g} className="bkct-genero">{g}</span>)}
        </div>
      )}
      <div className="bkct-meta">
        {c.telefono && <span>📞 {c.telefono}</span>}
        {c.whatsapp && <span>WhatsApp: {c.whatsapp}</span>}
        {ig && <span>IG: <a href={`https://instagram.com/${ig}`} target="_blank" rel="noreferrer">@{ig}</a></span>}
        {c.email && <span><a href={`mailto:${c.email}`}>{c.email}</a></span>}
        {c.web && <span><a href={c.web.startsWith("http") ? c.web : `https://${c.web}`} target="_blank" rel="noreferrer">{c.web.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a></span>}
      </div>
      {(c.ultimaNovedad || c.fechaRespuesta || c.fechaEnvio) && (
        <div className="bkct-novedad">
          {c.ultimaNovedad ?? (c.fechaRespuesta ? `Respondió el ${c.fechaRespuesta}` : `Enviado el ${c.fechaEnvio}`)}
        </div>
      )}
      <div className="bkct-actions">
        <button className="bkct-edit-btn" onClick={onEdit}>Editar</button>
        {c.zonaSugerida && <span className="bkct-hint" title="La zona se calculó por ciudad/provincia. Al editar y guardar queda fija.">zona sugerida</span>}
      </div>
    </div>
  );
}

function ContactModal({
  contact,
  zonaInicial,
  onClose,
  onSaved,
}: {
  contact: BookingContact | null;
  zonaInicial: ZonaId | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [tipo, setTipo] = useState(contact?.tipo ?? "Boliche / venue");
  const [nombre, setNombre] = useState(contact?.nombre ?? "");
  const [apellido, setApellido] = useState(contact?.apellido ?? "");
  const [cargo, setCargo] = useState(contact?.cargo ?? "");
  const [organismo, setOrganismo] = useState(contact?.organismo ?? "");
  const [venueNombre, setVenueNombre] = useState(contact?.venueNombre ?? "");
  const [ciudad, setCiudad] = useState(contact?.ciudad ?? "");
  const [provincia, setProvincia] = useState(contact?.provincia ?? "");
  const [pais, setPais] = useState(contact?.pais ?? "");
  // Zona: la guardada; si no hay, la sugerida para el contacto existente o la
  // de la pestaña abierta para uno nuevo. "" = que se calcule sola al guardar.
  const [zona, setZona] = useState<string>(contact?.zona ?? contact?.zonaEfectiva ?? zonaInicial ?? "");
  const [telefono, setTelefono] = useState(contact?.telefono ?? "");
  const [whatsapp, setWhatsapp] = useState(contact?.whatsapp ?? "");
  const [instagram, setInstagram] = useState(contact?.instagram ?? "");
  const [email, setEmail] = useState(contact?.email ?? "");
  const [web, setWeb] = useState(contact?.web ?? "");
  const [generos, setGeneros] = useState<string[]>(parseGeneros(contact?.generos));
  const [estado, setEstado] = useState(contact?.estado ?? "Sin contactar");
  const [fechaEnvio, setFechaEnvio] = useState(contact?.fechaEnvio ?? "");
  const [fechaRespuesta, setFechaRespuesta] = useState(contact?.fechaRespuesta ?? "");
  const [ultimaNovedad, setUltimaNovedad] = useState(contact?.ultimaNovedad ?? "");
  const [observaciones, setObservaciones] = useState(contact?.observaciones ?? "");
  const [fuente, setFuente] = useState(contact?.fuente ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const esOrganismo = tipo !== "Boliche / venue" && tipo !== "Otro";
  const zonaSugeridaAhora = sugerirZona({ ciudad, provincia, pais });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nombreFinal = nombre.trim() || organismo.trim();
    if (!nombreFinal) {
      setError(esOrganismo ? "Cargá el organismo o la persona de contacto." : "El nombre es obligatorio.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const url = contact ? `/api/booking/contacts/${encodeURIComponent(contact.id)}` : "/api/booking/contacts";
      const res = await fetch(url, {
        method: contact ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre: nombreFinal, apellido, cargo, organismo, venueNombre, tipo,
          ciudad, provincia, pais, zona: zona || zonaSugeridaAhora || null,
          telefono, whatsapp, instagram, email, web,
          generos: generos.join(GENEROS_SEP) || null,
          estado, fechaEnvio, fechaRespuesta, ultimaNovedad, observaciones, fuente,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "No se pudo guardar.");
        setSaving(false);
        return;
      }
      onSaved();
    } catch (err) {
      setError(String(err));
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!contact) return;
    if (!confirm("¿Eliminar este contacto?")) return;
    setSaving(true);
    await fetch(`/api/booking/contacts/${encodeURIComponent(contact.id)}`, { method: "DELETE" });
    onSaved();
  }

  return (
    <div className="bkct-modal-overlay" onClick={onClose}>
      <form className="bkct-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <h2>{contact ? "Editar contacto" : "Nuevo contacto"}</h2>

        <div className="bkct-field-row">
          <div className="bkct-field">
            <label>Tipo</label>
            <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
              {TIPOS_CONTACTO.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div className="bkct-field">
            <label>Estado</label>
            <select value={estado} onChange={(e) => setEstado(e.target.value)}>
              {ESTADOS_CONTACTO.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        </div>

        {esOrganismo && (
          <div className="bkct-field">
            <label>{tipo.startsWith("Fiesta") || tipo === "Festival privado" ? "Nombre de la fiesta / festival" : tipo === "Municipio" ? "Municipio" : tipo === "Provincia" ? "Organismo provincial" : "Productora / empresa"}</label>
            <input value={organismo} onChange={(e) => setOrganismo(e.target.value)} placeholder={tipo === "Municipio" ? "Municipalidad de ..." : ""} />
          </div>
        )}

        <div className="bkct-field-row">
          <div className="bkct-field">
            <label>{esOrganismo ? "Persona de contacto" : "Nombre"}</label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </div>
          <div className="bkct-field">
            <label>Apellido</label>
            <input value={apellido} onChange={(e) => setApellido(e.target.value)} />
          </div>
        </div>

        <div className="bkct-field-row">
          <div className="bkct-field">
            <label>{esOrganismo ? "Cargo" : "Rol (dueño, booker, RRPP...)"}</label>
            <input value={cargo} onChange={(e) => setCargo(e.target.value)} />
          </div>
          <div className="bkct-field">
            <label>{esOrganismo ? "Área / organizador" : "Boliche / venue"}</label>
            <input value={venueNombre} onChange={(e) => setVenueNombre(e.target.value)} />
          </div>
        </div>

        <div className="bkct-field">
          <label>Géneros que programa</label>
          <div>
            {GENEROS.map((g) => (
              <label key={g} className="bkct-genero-check">
                <input
                  type="checkbox"
                  checked={generos.includes(g)}
                  onChange={(e) => setGeneros((prev) => (e.target.checked ? [...prev, g] : prev.filter((x) => x !== g)))}
                />
                {g}
              </label>
            ))}
          </div>
        </div>

        <div className="bkct-modal-section">Ubicación</div>
        <div className="bkct-field-row">
          <div className="bkct-field">
            <label>Ciudad / partido / barrio</label>
            <input value={ciudad} onChange={(e) => setCiudad(e.target.value)} placeholder="Adrogué, Palermo, Tandil..." />
          </div>
          <div className="bkct-field">
            <label>Provincia</label>
            <input value={provincia} onChange={(e) => setProvincia(e.target.value)} />
          </div>
          <div className="bkct-field">
            <label>País</label>
            <input value={pais} onChange={(e) => setPais(e.target.value)} placeholder="Argentina" />
          </div>
        </div>
        <div className="bkct-field">
          <label>Zona</label>
          <select value={zona} onChange={(e) => setZona(e.target.value)}>
            <option value="">{zonaSugeridaAhora ? `Automática (${ZONA_LABEL[zonaSugeridaAhora]})` : "Automática (completá ciudad / provincia / país)"}</option>
            {ZONAS.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
          </select>
          {zona && zonaSugeridaAhora && zona !== zonaSugeridaAhora && (
            <span className="bkct-hint">Por la ubicación cargada sugerimos {ZONA_LABEL[zonaSugeridaAhora]}. Queda la que elegiste.</span>
          )}
        </div>

        <div className="bkct-modal-section">Contacto</div>
        <div className="bkct-field-row">
          <div className="bkct-field">
            <label>Teléfono</label>
            <input value={telefono} onChange={(e) => setTelefono(e.target.value)} />
          </div>
          <div className="bkct-field">
            <label>WhatsApp</label>
            <input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
          </div>
        </div>
        <div className="bkct-field-row">
          <div className="bkct-field">
            <label>Instagram</label>
            <input value={instagram} onChange={(e) => setInstagram(e.target.value)} />
          </div>
          <div className="bkct-field">
            <label>Email</label>
            <input value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="bkct-field">
            <label>Web</label>
            <input value={web} onChange={(e) => setWeb(e.target.value)} />
          </div>
        </div>

        <div className="bkct-modal-section">Seguimiento</div>
        <div className="bkct-field-row">
          <div className="bkct-field">
            <label>Fecha de envío</label>
            <input type="date" value={fechaEnvio} onChange={(e) => setFechaEnvio(e.target.value)} />
          </div>
          <div className="bkct-field">
            <label>Fecha de respuesta</label>
            <input type="date" value={fechaRespuesta} onChange={(e) => setFechaRespuesta(e.target.value)} />
          </div>
        </div>
        <div className="bkct-field">
          <label>Última novedad</label>
          <input value={ultimaNovedad} onChange={(e) => setUltimaNovedad(e.target.value)} placeholder="Pidieron rider y fechas de marzo" />
        </div>
        <div className="bkct-field">
          <label>Observaciones</label>
          <textarea value={observaciones} onChange={(e) => setObservaciones(e.target.value)} rows={3} />
        </div>
        <div className="bkct-field">
          <label>Fuente (de dónde salió el dato)</label>
          <input value={fuente} onChange={(e) => setFuente(e.target.value)} />
        </div>

        {error && <p style={{ color: "var(--crit-ink)", fontSize: 12.5 }}>{error}</p>}

        <div className="bkct-modal-actions">
          {contact ? (
            <button type="button" className="bkct-btn-danger" onClick={handleDelete} disabled={saving}>
              Eliminar
            </button>
          ) : <span />}
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="bkct-btn-ghost" onClick={onClose}>Cancelar</button>
            <button type="submit" className="bkct-btn-primary" disabled={saving}>
              {saving ? "Guardando..." : "Guardar"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
