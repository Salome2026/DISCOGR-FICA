import type { NextConfig } from "next";
import { DEPLOYMENT_ID } from "./lib/deploymentId";

// Cabeceras de seguridad para toda respuesta (auditoría 2026-12, S-6: no
// había ninguna). Deliberadamente conservadoras para no romper nada que ya
// funciona: la CSP solo fija las directivas estructurales (no se puede
// embeber el sitio, no hay plugins, <base> y los formularios quedan en el
// propio origen). script-src/style-src/img-src quedan fuera a propósito —
// las pantallas usan <style> inline, Next inyecta scripts inline sin nonce
// y las imágenes vienen de Drive, Spotify, OSM y Vercel Blob; restringirlos
// requiere nonces y un inventario de orígenes, trabajo aparte.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // Un id por deploy: Next lo usa para detectar "version skew" (una pestaña
  // vieja hablando con un deploy nuevo) y forzar una recarga completa en la
  // próxima navegación, y lo inyecta como data-dpl-id en <html>, que es de
  // donde app/components/AutoUpdate.tsx lee la versión cargada para
  // recargar sola la pantalla apenas sale un deploy nuevo.
  deploymentId: DEPLOYMENT_ID,
  // docusign-esign ships as a legacy UMD module whose (dead, Node never
  // takes it) AMD branch confuses the bundler's static analysis into
  // treating its `define(['oauth/Account'], ...)` calls as real imports.
  // Excluding it from bundling and letting Node's native `require` load it
  // directly (which correctly falls through to the CommonJS branch) avoids
  // that entirely.
  //
  // sharp ships native per-platform binaries (linux-x64, darwin-arm64, etc.)
  // resolved at runtime via dlopen — same "let Node require it directly"
  // treatment. This alone isn't enough on Vercel though: Vercel's own file
  // tracer doesn't always pick up the dlopen'd .so files sharp depends on
  // (@img/sharp-libvips-linux-x64), producing "ERR_DLOPEN_FAILED:
  // libvips-cpp.so... no such file" even though the package is present in
  // node_modules — outputFileTracingIncludes below forces those files into
  // every function that transitively imports lib/staticMap.ts or
  // lib/imageResize.ts (the only two files that import sharp).
  //
  // The include keys are route globs matched against the route path itself
  // (picomatch) — "/api/tourmanager/**/*" requires at least one segment
  // *after* tourmanager, so it never matched the base "/api/tourmanager"
  // route (only "/api/tourmanager/genericas" and deeper). Same story for
  // "/api/playlists/ingest/**/*" vs. the base "/api/playlists/ingest" route,
  // which is its *only* route. Trailing "/**" (no extra "/*") matches both
  // the base path and everything under it.
  serverExternalPackages: ["docusign-esign", "sharp"],
  outputFileTracingIncludes: {
    "/api/tourmanager/**": [
      "./node_modules/sharp/**/*",
      "./node_modules/@img/sharp-linux-x64/**/*",
      "./node_modules/@img/sharp-libvips-linux-x64/**/*",
    ],
    "/api/playlists/ingest/**": [
      "./node_modules/sharp/**/*",
      "./node_modules/@img/sharp-linux-x64/**/*",
      "./node_modules/@img/sharp-libvips-linux-x64/**/*",
    ],
  },
  // packages/shared is a raw-TypeScript workspace package (no build step —
  // the Expo mobile app consumes the same source via Metro) — this tells
  // Next to transpile it inline instead of expecting compiled JS.
  transpilePackages: ["@discografica/shared"],
};

export default nextConfig;
