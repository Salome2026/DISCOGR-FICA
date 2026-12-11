"use client";

import { useEffect } from "react";

// Mantiene cada pantalla abierta al día sin que nadie tenga que recargar:
// consulta /api/version cada tanto (y cada vez que la app vuelve al frente)
// y, si el deploy que sirve el servidor ya no es el que está cargado en
// esta pestaña, recarga la página. Si hay un formulario con datos sin
// guardar (window.__unsavedForm, que setea NuevoLanzamientoForm) espera a
// que se cierre o se envíe antes de recargar, para no perder nada.
//
// El id propio sale del atributo data-dpl-id que Next inyecta en <html>
// cuando next.config tiene deploymentId (ver next.config.ts).
const POLL_MS = 30_000;

declare global {
  interface Window {
    __unsavedForm?: boolean;
  }
}

export default function AutoUpdate() {
  useEffect(() => {
    const mine = document.documentElement.getAttribute("data-dpl-id");
    if (!mine) return;

    let pendingReload = false;
    let cancelled = false;

    const reloadWhenSafe = () => {
      if (window.__unsavedForm) {
        pendingReload = true;
        return;
      }
      window.location.reload();
    };

    const check = async () => {
      if (cancelled) return;
      if (pendingReload) {
        reloadWhenSafe();
        return;
      }
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { id?: string };
        if (data.id && data.id !== "dev" && data.id !== mine) reloadWhenSafe();
      } catch {
        // Sin red o servidor caído: se vuelve a intentar en el próximo tick.
      }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };

    const timer = window.setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    // Si el formulario se cerró o se envió con una recarga pendiente, no
    // esperar al próximo tick: el propio form avisa con este evento.
    window.addEventListener("unsaved-form-cleared", check);
    check();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
      window.removeEventListener("unsaved-form-cleared", check);
    };
  }, []);

  return null;
}
