import type { Metadata, Viewport } from "next";
import { Jost } from "next/font/google";

// Tipografía del lockup "VPO AI" (ver app/components/VpoAiLogo.tsx):
// geométrica, misma familia visual que las letras del logo. Solo se carga
// en esta ruta, el resto de la plataforma no la necesita.
const jost = Jost({
  variable: "--font-vpo-ai",
  subsets: ["latin"],
  weight: ["300", "400"],
});

export const metadata: Metadata = {
  title: "VPO AI",
  description: "VPO AI — Intelligence System",
};

// Pantalla negra de borde a borde en el celular, sin zoom accidental al
// tocar el micrófono repetidas veces.
export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function VpoAiLayout({ children }: { children: React.ReactNode }) {
  return <div className={jost.variable}>{children}</div>;
}
