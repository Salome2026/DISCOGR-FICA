// Archivos que VPO AI entrega a pedido (Salomé: "que me pueda mandar los
// planes o lo que le pida en PDF; si le pido una planilla, que me la haga").
//
// Protocolo con el modelo: cuando la persona pide un documento o una
// planilla, el modelo responde primero un resumen corto en prosa (eso es lo
// que se lee en voz alta) y después un bloque
//
//   <<<ARCHIVO pdf|Título del documento>>>
//   ...contenido en markdown simple...
//   <<<FIN>>>
//
// o <<<ARCHIVO xlsx|Título>>> con hojas "### Nombre de hoja" y filas
// separadas por "|". El servidor retiene el bloque (no se muestra ni se
// lee), lo convierte en PDF o XLSX y lo manda como {file} al final.
// Este módulo es puro (sin React ni Node): parser del protocolo, parser del
// markdown simple y generador XLSX mínimo (zip sin compresión + XML).

export type VpoAiFileKind = "pdf" | "xlsx";
// "mail": no es un archivo sino un correo para enviar (ver parseMailBody);
// el título del bloque es el asunto.
export type VpoAiDocKind = VpoAiFileKind | "mail";
export type VpoAiDocument = { kind: VpoAiDocKind; title: string; body: string };

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export function extractEmails(text: string): string[] {
  const out: string[] = [];
  for (const m of text.match(EMAIL_RE) ?? []) {
    const e = m.toLowerCase();
    if (!out.includes(e)) out.push(e);
  }
  return out;
}

// Cuerpo de un bloque mail: líneas iniciales "Para: a@b, c@d" / "CC: ..."
// (en cualquier orden, opcionales) y después el texto del correo.
export function parseMailBody(body: string): { to: string[]; cc: string[]; text: string } {
  const lines = body.replace(/\r/g, "").split("\n");
  const to: string[] = [];
  const cc: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t) {
      i++;
      continue;
    }
    const m = /^(para|to|destinatarios?|cc|con copia)\s*:\s*(.*)$/i.exec(t);
    if (!m) break;
    const target = /^(cc|con copia)$/i.test(m[1]) ? cc : to;
    for (const e of extractEmails(m[2])) if (!target.includes(e)) target.push(e);
    i++;
  }
  return { to, cc: cc.filter((e) => !to.includes(e)), text: lines.slice(i).join("\n").trim() };
}

export const DOC_OPEN = "<<<ARCHIVO";
export const DOC_CLOSE = "<<<FIN>>>";

export function parseDocHeader(header: string): { kind: VpoAiDocKind; title: string } {
  const [rawKind, ...rest] = header.split("|");
  const k = rawKind.trim().toLowerCase();
  const kind: VpoAiDocKind =
    k === "xlsx" || k === "excel" || k === "planilla" || k === "csv" ? "xlsx" : k === "mail" || k === "email" || k === "correo" ? "mail" : "pdf";
  const title =
    rest.join("|").trim().replace(/^["“”']+|["“”']+$/g, "") || (kind === "pdf" ? "Documento VPO AI" : kind === "xlsx" ? "Planilla VPO AI" : "Mensaje de VPO Corp");
  return { kind, title: title.slice(0, 120) };
}

// Separa el texto en streaming en texto para mostrar y documentos. Guarda
// en `tail` lo que podría ser el comienzo de un marcador cortado entre dos
// chunks, así nunca se ve "<<<ARCH" en pantalla ni se pierde un bloque.
export function createDocSplitter() {
  let tail = "";
  let doc: { kind: VpoAiDocKind; title: string; body: string } | null = null;

  const partialSuffix = (s: string, marker: string): number => {
    const max = Math.min(s.length, marker.length - 1);
    for (let n = max; n > 0; n--) if (s.endsWith(marker.slice(0, n))) return n;
    return 0;
  };

  const feed = (chunk: string): ({ text: string } | { document: VpoAiDocument })[] => {
    const out: ({ text: string } | { document: VpoAiDocument })[] = [];
    let s = tail + chunk;
    tail = "";
    for (;;) {
      if (!doc) {
        const idx = s.indexOf(DOC_OPEN);
        if (idx < 0) {
          const keep = partialSuffix(s, DOC_OPEN);
          const text = s.slice(0, s.length - keep);
          tail = s.slice(s.length - keep);
          if (text) out.push({ text });
          break;
        }
        const before = s.slice(0, idx).replace(/\s+$/, "");
        if (before) out.push({ text: before });
        const end = s.indexOf(">>>", idx + DOC_OPEN.length);
        if (end < 0) {
          tail = s.slice(idx);
          break;
        }
        doc = { ...parseDocHeader(s.slice(idx + DOC_OPEN.length, end)), body: "" };
        s = s.slice(end + 3).replace(/^\n/, "");
        continue;
      }
      const idx = s.indexOf(DOC_CLOSE);
      if (idx < 0) {
        const keep = partialSuffix(s, DOC_CLOSE);
        doc.body += s.slice(0, s.length - keep);
        tail = s.slice(s.length - keep);
        break;
      }
      doc.body += s.slice(0, idx);
      out.push({ document: { ...doc, body: doc.body.trim() } });
      doc = null;
      s = s.slice(idx + DOC_CLOSE.length).replace(/^\s+/, "");
    }
    return out;
  };

  const flush = (): ({ text: string } | { document: VpoAiDocument })[] => {
    const out: ({ text: string } | { document: VpoAiDocument })[] = [];
    if (doc) {
      // El modelo se olvidó del cierre: el documento va igual con lo que hay.
      doc.body += tail;
      if (doc.body.trim()) out.push({ document: { ...doc, body: doc.body.trim() } });
      doc = null;
    } else if (tail.trim()) {
      out.push({ text: tail });
    }
    tail = "";
    return out;
  };

  return { feed, flush, inDocument: () => doc !== null };
}

// --- Markdown simple → bloques --------------------------------------------

export type DocBlock =
  | { type: "h1" | "h2" | "h3"; text: string }
  | { type: "p"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "table"; rows: string[][] };

export function parseMarkdownLite(md: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  const lines = md.replace(/\r/g, "").split("\n");
  let para: string[] = [];
  let list: { type: "ul" | "ol"; items: string[] } | null = null;
  let table: string[][] | null = null;

  const flushPara = () => {
    if (para.length) blocks.push({ type: "p", text: para.join(" ").trim() });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(list);
    list = null;
  };
  const flushTable = () => {
    if (table && table.length) blocks.push({ type: "table", rows: table });
    table = null;
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushTable();
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const t = line.trim();
    if (!t) {
      flushAll();
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(t);
    if (h) {
      flushAll();
      const level = h[1].length;
      blocks.push({ type: level === 1 ? "h1" : level === 2 ? "h2" : "h3", text: stripInline(h[2]) });
      continue;
    }
    if (/^\|?\s*:?-{2,}/.test(t) && t.includes("-") && /^[\s|:-]+$/.test(t)) continue; // separador de tabla
    if (t.startsWith("|") || (table && t.includes("|"))) {
      flushPara();
      flushList();
      const cells = t
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => stripInline(c.trim()));
      (table ??= []).push(cells);
      continue;
    }
    flushTable();
    const ul = /^[-*•]\s+(.*)$/.exec(t);
    const ol = /^\d+[.)]\s+(.*)$/.exec(t);
    if (ul || ol) {
      flushPara();
      const type = ul ? "ul" : "ol";
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [] };
      }
      list.items.push(stripInline((ul ?? ol)![1]));
      continue;
    }
    flushList();
    para.push(stripInline(t));
  }
  flushAll();
  return blocks;
}

function stripInline(s: string): string {
  return s
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`(.+?)`/g, "$1")
    .replace(/\*(?!\s)(.+?)\*/g, "$1")
    .trim();
}

// --- Planilla: "### Hoja" + filas con "|" → hojas --------------------------

export type SheetData = { name: string; rows: string[][] };

export function parseSheets(body: string, fallbackName = "Hoja 1"): SheetData[] {
  const sheets: SheetData[] = [];
  let current: SheetData | null = null;
  for (const raw of body.replace(/\r/g, "").split("\n")) {
    const t = raw.trim();
    if (!t) continue;
    const h = /^#{1,3}\s+(.*)$/.exec(t);
    if (h) {
      // "### Hoja Cronograma" → "Cronograma" (el prefijo es del protocolo).
      const name = h[1].trim().replace(/^hoja\s*[:·-]?\s*/i, "").trim();
      current = { name: name.slice(0, 31) || fallbackName, rows: [] };
      sheets.push(current);
      continue;
    }
    if (/^[\s|:-]+$/.test(t) && t.includes("-")) continue;
    if (!t.includes("|") && !t.includes("\t") && !t.includes(";")) {
      // Línea suelta: va como fila de una celda (título o nota).
      (current ??= newSheet(sheets, fallbackName)).rows.push([stripInline(t)]);
      continue;
    }
    const sep = t.includes("|") ? "|" : t.includes("\t") ? "\t" : ";";
    const cells = t
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split(sep)
      .map((c) => stripInline(c.trim()));
    (current ??= newSheet(sheets, fallbackName)).rows.push(cells);
  }
  return sheets.filter((s) => s.rows.length);
}

function newSheet(sheets: SheetData[], name: string): SheetData {
  const s = { name, rows: [] as string[][] };
  sheets.push(s);
  return s;
}

// --- XLSX mínimo (sin dependencias) ----------------------------------------
// Un .xlsx es un zip con XML. Se escribe el zip "stored" (sin comprimir):
// para una planilla de trabajo son unos pocos KB y cualquier Excel, Numbers
// o Google Sheets lo abre.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStored(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  const dosTime = 0;
  const dosDate = (1 << 5) | 1 | ((2026 - 1980) << 9); // fecha fija, válida
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new Uint8Array(30 + name.length + f.data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, f.data.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(f.data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const total = offset + centralSize + 22;
  const out = new Uint8Array(total);
  let p = 0;
  for (const l of locals) {
    out.set(l, p);
    p += l.length;
  }
  for (const c of centrals) {
    out.set(c, p);
    p += c.length;
  }
  out.set(end, p);
  return out;
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function colName(i: number): string {
  let s = "";
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

function sheetXml(rows: string[][]): string {
  const width = Math.max(1, ...rows.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, i) => {
    const w = Math.min(60, Math.max(10, ...rows.map((r) => (r[i] ?? "").length * 1.1 + 2)));
    return `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(1)}" customWidth="1"/>`;
  }).join("");
  const body = rows
    .map((r, ri) => {
      const cells = r
        .map((v, ci) => {
          const ref = `${colName(ci)}${ri + 1}`;
          const style = ri === 0 ? ' s="1"' : "";
          const num = v.replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
          if (v !== "" && /^-?\d+(\.\d+)?$/.test(num) && !/^0\d/.test(v.trim())) return `<c r="${ref}"${style}><v>${num}</v></c>`;
          if (v === "") return "";
          return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(v)}</t></is></c>`;
        })
        .join("");
      return `<row r="${ri + 1}">${cells}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`;
}

export function buildXlsx(sheets: SheetData[], title: string): Uint8Array {
  const enc = new TextEncoder();
  const safe = sheets.length ? sheets : [{ name: "Hoja 1", rows: [[title]] }];
  const names = safe.map((s, i) => xmlEscape((s.name || `Hoja ${i + 1}`).replace(/[\\/?*[\]:]/g, " ").slice(0, 31)));
  const files: { name: string; data: Uint8Array }[] = [];
  files.push({
    name: "[Content_Types].xml",
    data: enc.encode(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${safe.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`
    ),
  });
  files.push({
    name: "_rels/.rels",
    data: enc.encode(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    ),
  });
  files.push({
    name: "xl/workbook.xml",
    data: enc.encode(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`
    ),
  });
  files.push({
    name: "xl/_rels/workbook.xml.rels",
    data: enc.encode(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${safe.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${safe.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    ),
  });
  files.push({
    name: "xl/styles.xml",
    data: enc.encode(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF15161A"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
    ),
  });
  safe.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXml(s.rows)) }));
  return zipStored(files);
}

export function safeFilename(title: string, ext: string): string {
  const base = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return `${base || "vpo-ai"}.${ext}`;
}
