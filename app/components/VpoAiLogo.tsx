// Lockup "VPO AI": las letras del logo oficial (public/vpo-ai-mark.png, el
// mismo PNG metálico de public/vpo-logo.png sin el "CORP" de abajo — ver
// scripts/generate-vpo-ai-mark.mjs) y un "AI" al lado con la tipografía
// geométrica del logo y el mismo degradé plata/teal cepillado, más la
// bajada "INTELLIGENCE SYSTEM" con el tracking abierto del "CORP" original.
//
// El "AI" es texto y no PNG a propósito: el archivo de fuente del logo no
// está en el repo, así que se usa Jost (geométrica, misma familia visual
// que las letras VPO) cargada en app/ai/layout.tsx — si aparece el .otf
// original, alcanza con cambiar la fuente ahí.
/* eslint-disable @next/next/no-img-element */

export default function VpoAiLogo({ height = 64, caption = "INTELLIGENCE SYSTEM" }: { height?: number; caption?: string | null }) {
  return (
    <div className="vpoai-logo" style={{ ["--h" as string]: `${height}px` }}>
      <style>{`
        .vpoai-logo { display:flex; flex-direction:column; align-items:center; gap:calc(var(--h) * .22); user-select:none; }
        .vpoai-logo-row { display:flex; align-items:center; gap:calc(var(--h) * .26); line-height:0; }
        .vpoai-logo-mark { height:var(--h); width:auto; display:block;
          filter: drop-shadow(0 calc(var(--h) * .18) calc(var(--h) * .5) rgba(230,230,236,.16)); }
        .vpoai-logo-ai {
          font-family: var(--font-vpo-ai, var(--font-display)); font-weight: 300;
          font-size: calc(var(--h) * 1.22); line-height: 1; letter-spacing: .02em;
          background: linear-gradient(90deg, #5c8f93 0%, #c9cbd1 28%, #f4f4f6 42%, #b9bcc3 58%, #4f8488 78%, #93a2a6 100%);
          -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent;
          filter: drop-shadow(0 calc(var(--h) * .18) calc(var(--h) * .5) rgba(230,230,236,.16));
          /* Compensa la caja de la fuente para que la línea base del AI
             quede a la altura de la base de las letras del PNG. */
          transform: translateY(calc(var(--h) * -.02));
        }
        .vpoai-logo-caption {
          font-family: var(--font-vpo-ai, var(--font-display)); font-weight: 400;
          font-size: calc(var(--h) * .19); letter-spacing: .62em; text-indent: .62em; text-transform: uppercase;
          color: #8e8f95; white-space: nowrap;
        }
      `}</style>
      <div className="vpoai-logo-row">
        <img src="/vpo-ai-mark.png" alt="VPO" className="vpoai-logo-mark" width={2498} height={983} draggable={false} />
        <span className="vpoai-logo-ai" aria-label="AI">AI</span>
      </div>
      {caption ? <div className="vpoai-logo-caption">{caption}</div> : null}
    </div>
  );
}
