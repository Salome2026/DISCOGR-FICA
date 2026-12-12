"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { canUseVpoAi, isAdminAreaPath } from "@/lib/vpoAiAccess";

// Acceso a VPO AI, montado una sola vez desde Providers (mismo criterio que
// ArAgentWidget/BackButton). Solo para la cuenta habilitada en
// lib/vpoAiAccess.ts y solo dentro del área de administración (/admin/*) —
// ni en Label (/dashboard y lo que cuelga de ahí) ni en ningún otro módulo. Abajo a la izquierda: la burbuja del agente de A&R
// ya vive abajo a la derecha y la flechita de volver arriba a la izquierda.
const HIDDEN_PATHS = new Set(["/", "/ai"]);

export default function VpoAiLauncher() {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const user = session?.user as { email?: string | null; roles?: string[]; invalid?: boolean } | undefined;
  if (HIDDEN_PATHS.has(pathname) || pathname.startsWith("/ai/")) return null;
  if (!isAdminAreaPath(pathname)) return null;
  if (status !== "authenticated" || user?.invalid || !canUseVpoAi(user)) return null;

  return (
    <Link href="/ai" className="vpoai-launcher" aria-label="Abrir VPO AI">
      <style>{`
        .vpoai-launcher { position:fixed; left:18px; bottom:18px; z-index:60; display:flex; align-items:center; gap:9px;
          padding:9px 14px 9px 10px; border-radius:999px; text-decoration:none; color:var(--text-1);
          background: var(--glass-bg-strong); border:1px solid var(--glass-border);
          backdrop-filter: blur(20px) saturate(1.7); -webkit-backdrop-filter: blur(20px) saturate(1.7);
          box-shadow: var(--shadow-glass); font-size:12.5px; font-weight:700; letter-spacing:.04em;
          transition: transform var(--dur-fast) var(--ease-out), border-color var(--dur-base) var(--ease-out); }
        .vpoai-launcher:hover { transform: translateY(-1px); border-color: var(--accent); }
        .vpoai-launcher-orb { width:26px; height:26px; border-radius:50%; background:#fff; display:flex; align-items:center; justify-content:center;
          box-shadow: 0 0 0 4px rgba(255,255,255,.08), 0 0 18px rgba(63,198,209,.35); }
        .vpoai-launcher-orb svg { width:14px; height:14px; }
        @media (max-width:640px) { .vpoai-launcher { left:12px; bottom:12px; padding:8px 12px 8px 8px; } }
      `}</style>
      <span className="vpoai-launcher-orb" aria-hidden>
        <svg viewBox="0 0 24 24" fill="none" stroke="#0a0a0c" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="3" width="6" height="11" rx="3" fill="#0a0a0c" stroke="none" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </span>
      <span>VPO AI</span>
    </Link>
  );
}
