import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import VpoAiDoc from "@/lib/pdf/VpoAiDoc";
import { buildXlsx, parseMarkdownLite, parseSheets, safeFilename, type VpoAiDocument } from "@/lib/vpoAiDocs";

// Convierte el documento que armó el modelo (ver lib/vpoAiDocs.ts) en el
// archivo real que se manda a la pantalla: PDF con la línea visual de VPO
// o planilla XLSX. Solo del lado del servidor (react-pdf).
export type VpoAiFile = { kind: "pdf" | "xlsx"; title: string; filename: string; mimeType: string; data: string };

export async function renderVpoAiFile(doc: VpoAiDocument & { kind: "pdf" | "xlsx" }, generatedFor: string | null): Promise<VpoAiFile> {
  if (doc.kind === "xlsx") {
    const bytes = buildXlsx(parseSheets(doc.body), doc.title);
    return {
      kind: "xlsx",
      title: doc.title,
      filename: safeFilename(doc.title, "xlsx"),
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      data: Buffer.from(bytes).toString("base64"),
    };
  }
  const blocks = parseMarkdownLite(doc.body);
  const buffer = await renderToBuffer(React.createElement(VpoAiDoc, { title: doc.title, blocks, generatedFor }));
  return { kind: "pdf", title: doc.title, filename: safeFilename(doc.title, "pdf"), mimeType: "application/pdf", data: Buffer.from(buffer).toString("base64") };
}
