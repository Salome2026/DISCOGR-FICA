import React from "react";
import { Document, Page, Text, View, StyleSheet, Font } from "@react-pdf/renderer";
import type { DocBlock } from "@/lib/vpoAiDocs";
import { sanitizePdfText } from "@/lib/pdf/textUtils";

// PDF de lo que VPO AI entrega a pedido (planes, estrategias, informes):
// misma línea visual que PlanPersonalizadoDoc (tapa negra, acento teal,
// Helvetica) pero con contenido libre en bloques (títulos, párrafos,
// viñetas, tablas) que sale del markdown simple del modelo.

Font.registerHyphenationCallback((word: string) => [word]);

const TEAL = "#2a8c94";
const INK = "#15161a";
const GRAY = "#5a5d68";
const LIGHT = "#eef0f2";
const LINE = "#dcdfe3";

const styles = StyleSheet.create({
  coverPage: { padding: 0, backgroundColor: INK },
  coverInner: { flex: 1, padding: 56, justifyContent: "space-between" },
  coverKicker: { fontSize: 11, color: TEAL, letterSpacing: 2, textTransform: "uppercase", marginBottom: 14 },
  coverBar: { width: 46, height: 4, backgroundColor: TEAL, marginBottom: 22 },
  coverTitle: { fontSize: 30, color: "#ffffff", fontFamily: "Helvetica-Bold", lineHeight: 1.2, marginBottom: 14 },
  coverMeta: { fontSize: 12, color: "#b7bac2", lineHeight: 1.7 },
  coverFooter: { fontSize: 9.5, color: "#8b8e97" },
  page: { padding: "48 44 56", fontSize: 10.5, fontFamily: "Helvetica", color: INK, lineHeight: 1.45 },
  h1: { fontSize: 17, fontFamily: "Helvetica-Bold", color: INK, marginTop: 14, marginBottom: 4 },
  h1Rule: { height: 2, backgroundColor: TEAL, width: 28, marginBottom: 12, marginTop: 2 },
  h2: { fontSize: 13, fontFamily: "Helvetica-Bold", color: INK, marginTop: 12, marginBottom: 6 },
  h3: { fontSize: 10, fontFamily: "Helvetica-Bold", color: TEAL, letterSpacing: 1, textTransform: "uppercase", marginTop: 10, marginBottom: 4 },
  p: { fontSize: 10, color: GRAY, marginBottom: 8, lineHeight: 1.5 },
  li: { flexDirection: "row", marginBottom: 4, paddingRight: 8 },
  liBullet: { width: 14, fontSize: 10, color: TEAL },
  liText: { flex: 1, fontSize: 10, color: GRAY, lineHeight: 1.45 },
  table: { marginTop: 4, marginBottom: 10, borderWidth: 1, borderColor: LINE, borderStyle: "solid", borderRadius: 4 },
  tr: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: LINE, borderBottomStyle: "solid" },
  trHead: { flexDirection: "row", backgroundColor: LIGHT, borderBottomWidth: 1.5, borderBottomColor: INK, borderBottomStyle: "solid" },
  td: { flex: 1, fontSize: 8.5, color: GRAY, padding: "5 6", lineHeight: 1.35 },
  th: { flex: 1, fontSize: 8.5, fontFamily: "Helvetica-Bold", color: INK, padding: "5 6" },
  footer: { position: "absolute", bottom: 28, left: 44, right: 44, flexDirection: "row", justifyContent: "space-between", fontSize: 8, color: "#9a9da8", borderTopWidth: 1, borderTopColor: LINE, paddingTop: 8 },
});

// Helvetica (WinAnsi) no tiene emojis ni flechas: se reemplazan para que no
// salgan cuadrados en el PDF.
function clean(s: string): string {
  return sanitizePdfText(
    s
      .replace(/[→➡]/g, "->")
      .replace(/[←]/g, "<-")
      .replace(/[✓✔✅]/g, "OK")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
      .replace(/•/g, "-")
  );
}

export default function VpoAiDoc({ title, blocks, generatedFor }: { title: string; blocks: DocBlock[]; generatedFor: string | null }) {
  const date = new Date().toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric" });
  // Si el documento arranca con un H1 igual al título, no se repite.
  const body = blocks.length && blocks[0].type === "h1" && clean(blocks[0].text).toLowerCase() === clean(title).toLowerCase() ? blocks.slice(1) : blocks;
  return (
    <Document title={title} author="VPO AI">
      <Page size="A4" style={styles.coverPage}>
        <View style={styles.coverInner}>
          <View>
            <Text style={styles.coverKicker}>VPO AI · Intelligence System</Text>
            <View style={styles.coverBar} />
            <Text style={styles.coverTitle}>{clean(title)}</Text>
            <Text style={styles.coverMeta}>
              {generatedFor ? `Preparado para ${clean(generatedFor)}\n` : ""}
              {date}
            </Text>
          </View>
          <Text style={styles.coverFooter}>VPO Corp · generado por VPO AI</Text>
        </View>
      </Page>
      <Page size="A4" style={styles.page}>
        {body.map((b, i) => {
          switch (b.type) {
            case "h1":
              return (
                <View key={i} wrap={false}>
                  <Text style={styles.h1}>{clean(b.text)}</Text>
                  <View style={styles.h1Rule} />
                </View>
              );
            case "h2":
              return <Text key={i} style={styles.h2}>{clean(b.text)}</Text>;
            case "h3":
              return <Text key={i} style={styles.h3}>{clean(b.text)}</Text>;
            case "p":
              return <Text key={i} style={styles.p}>{clean(b.text)}</Text>;
            case "ul":
            case "ol":
              return (
                <View key={i} style={{ marginBottom: 6 }}>
                  {b.items.map((it, j) => (
                    <View key={j} style={styles.li}>
                      <Text style={styles.liBullet}>{b.type === "ol" ? `${j + 1}.` : "-"}</Text>
                      <Text style={styles.liText}>{clean(it)}</Text>
                    </View>
                  ))}
                </View>
              );
            case "table": {
              const [head, ...rows] = b.rows;
              const width = Math.max(...b.rows.map((r) => r.length));
              const pad = (r: string[]) => Array.from({ length: width }, (_, k) => r[k] ?? "");
              return (
                <View key={i} style={styles.table}>
                  <View style={styles.trHead}>
                    {pad(head).map((c, k) => (
                      <Text key={k} style={styles.th}>{clean(c)}</Text>
                    ))}
                  </View>
                  {rows.map((r, ri) => (
                    <View key={ri} style={styles.tr} wrap={false}>
                      {pad(r).map((c, k) => (
                        <Text key={k} style={styles.td}>{clean(c)}</Text>
                      ))}
                    </View>
                  ))}
                </View>
              );
            }
          }
        })}
        <View style={styles.footer} fixed>
          <Text>{clean(title)}</Text>
          <Text render={({ pageNumber }) => `${pageNumber}`} />
        </View>
      </Page>
    </Document>
  );
}
