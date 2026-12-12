// Genera public/vpo-ai-mark.png: las letras "VPO" solas (sin el "CORP" de
// abajo) recortadas del logo oficial public/vpo-logo.png, con la misma
// textura metálica teal/plata. Es el bloque izquierdo del lockup "VPO AI"
// de app/components/VpoAiLogo.tsx — el "AI" se renderiza al lado como
// texto, con la tipografía y el degradé metálico del logo.
//
// Medido sobre el canal alfa del PNG original (2539x1298): las letras
// ocupan las filas 40..983 y las columnas 40..2498; "CORP" vive en las
// filas 1158..1257. Se recorta con un margen chico alrededor de las letras.
//
//   node scripts/generate-vpo-ai-mark.mjs
import sharp from "sharp";

const SRC = "public/vpo-logo.png";
const OUT = "public/vpo-ai-mark.png";

const LEFT = 20, TOP = 20, RIGHT = 2518, BOTTOM = 1003;

await sharp(SRC)
  .extract({ left: LEFT, top: TOP, width: RIGHT - LEFT, height: BOTTOM - TOP })
  .png()
  .toFile(OUT);

const meta = await sharp(OUT).metadata();
console.log(`${OUT}: ${meta.width}x${meta.height}`);
