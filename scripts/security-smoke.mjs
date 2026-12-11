// Pruebas de humo de seguridad (correcciones de 2026-12). Solo HTTP: corre
// contra un servidor levantado (local o preview), nunca modifica producción
// salvo las cuentas de prueba que se le indiquen.
//
// Uso:
//   SMOKE_BASE_URL=http://localhost:3000 \
//   SMOKE_EMAIL=... SMOKE_PASSWORD=...            # cuenta SIN 2FA, con algún módulo
//   SMOKE_2FA_EMAIL=... SMOKE_2FA_PASSWORD=...    # (opcional) cuenta de prueba: se le activa y
//                                                 #  desactiva 2FA y al final queda bloqueada 15 min
//   CRON_SECRET=...                               # (opcional) para probar los crons
//   node scripts/security-smoke.mjs
//
// Qué verifica: cabeceras de seguridad; /api/releases y /api/ranking piden
// sesión; crons exigen CRON_SECRET; endpoints de contraseña común eliminados;
// cambiar la contraseña NO cierra las sesiones abiertas; "cerrar sesión en
// todos mis dispositivos" sí las cierra; 2FA sigue funcionando (incluido el
// dispositivo de confianza); el bloqueo por intentos sigue activo.
import * as OTPAuth from "otpauth";

const BASE = (process.env.SMOKE_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const EMAIL = process.env.SMOKE_EMAIL;
const PASSWORD = process.env.SMOKE_PASSWORD;
const EMAIL_2FA = process.env.SMOKE_2FA_EMAIL;
const PASSWORD_2FA = process.env.SMOKE_2FA_PASSWORD;
const CRON_SECRET = process.env.CRON_SECRET;

if (!EMAIL || !PASSWORD) {
  console.error("Faltan SMOKE_EMAIL / SMOKE_PASSWORD.");
  process.exit(2);
}

let failures = 0;
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}

class Jar {
  constructor() { this.cookies = new Map(); }
  header() { return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; "); }
  absorb(res) {
    for (const sc of res.headers.getSetCookie?.() ?? []) {
      const [pair, ...attrs] = sc.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /max-age=0|expires=Thu, 01 Jan 1970/i.test(a));
      if (expired || value === "") this.cookies.delete(name); else this.cookies.set(name, value);
    }
  }
  has(re) { return [...this.cookies.keys()].some((k) => re.test(k)); }
}

async function req(jar, path, init = {}) {
  const headers = new Headers(init.headers || {});
  if (jar) headers.set("cookie", jar.header());
  const res = await fetch(BASE + path, { ...init, headers, redirect: "manual" });
  if (jar) jar.absorb(res);
  let body = null;
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) body = await res.json().catch(() => null);
  else body = await res.text().catch(() => "");
  return { res, body };
}

const json = (obj) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(obj) });

async function loginCheck(jar, email, password) {
  return req(jar, "/api/auth/login-check", json({ email, password }));
}

// Mismo flujo que signIn("credentials", { redirect: false }) de next-auth/react.
async function signIn(jar, email, password, totpCode) {
  const { body: csrf } = await req(jar, "/api/auth/csrf");
  const form = new URLSearchParams({ csrfToken: csrf.csrfToken, email, password, callbackUrl: BASE + "/" });
  if (totpCode) form.set("totpCode", totpCode);
  const { res, body } = await req(jar, "/api/auth/callback/credentials", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-auth-return-redirect": "1" },
    body: form.toString(),
  });
  const url = body?.url || res.headers.get("location") || "";
  const ok = jar.has(/session-token/) && !/error=/.test(url);
  return { ok, url };
}

async function me(jar) {
  const { body } = await req(jar, "/api/me");
  return body;
}

(async () => {
  console.log(`Base: ${BASE}\n`);

  // 1. Cabeceras
  {
    const { res } = await req(null, "/");
    const h = (k) => res.headers.get(k) || "";
    check("HSTS presente", /max-age=\d+/.test(h("strict-transport-security")), h("strict-transport-security"));
    check("X-Content-Type-Options nosniff", h("x-content-type-options") === "nosniff");
    check("X-Frame-Options DENY", h("x-frame-options") === "DENY");
    check("Referrer-Policy", h("referrer-policy") !== "", h("referrer-policy"));
    check("Permissions-Policy", h("permissions-policy") !== "", h("permissions-policy"));
    check("CSP frame-ancestors 'none'", /frame-ancestors 'none'/.test(h("content-security-policy")), h("content-security-policy"));
    check("Sin X-Powered-By", h("x-powered-by") === "");
  }

  // 2. Endpoints que antes eran públicos
  {
    const a = await req(null, "/api/releases");
    check("GET /api/releases sin sesión → 401", a.res.status === 401, `status ${a.res.status}`);
    const b = await req(null, "/api/releases", json({ nombre: "smoke-no-debe-crearse" }));
    check("POST /api/releases sin sesión → 401", b.res.status === 401, `status ${b.res.status}`);
    const c = await req(null, "/api/ranking");
    check("GET /api/ranking sin sesión → 401", c.res.status === 401, `status ${c.res.status}`);
    const d = await req(null, "/api/ranking", { headers: { authorization: "Bearer not-a-real-token" } });
    check("GET /api/ranking con Bearer inválido → 401", d.res.status === 401, `status ${d.res.status}`);
  }

  // 3. Crons
  {
    const a = await req(null, "/api/cron/sync-docusign");
    check("Cron sin Authorization → 401 o 503 (nunca ejecuta)", a.res.status === 401 || a.res.status === 503, `status ${a.res.status}`);
    const b = await req(null, "/api/cron/sync-docusign", { headers: { authorization: "Bearer definitivamente-incorrecto" } });
    check("Cron con secreto incorrecto → 401 o 503", b.res.status === 401 || b.res.status === 503, `status ${b.res.status}`);
    for (const p of ["/api/cron/sync-listeners", "/api/cron/ar-scan"]) {
      const r = await req(null, p);
      check(`${p} sin Authorization → 401 o 503`, r.res.status === 401 || r.res.status === 503, `status ${r.res.status}`);
    }
    if (CRON_SECRET) {
      const c = await req(null, "/api/cron/sync-docusign", { headers: { authorization: `Bearer ${CRON_SECRET}` } });
      check("Cron con CRON_SECRET correcto → 200", c.res.status === 200, `status ${c.res.status} ${JSON.stringify(c.body).slice(0, 80)}`);
    } else {
      console.log("skip  Cron con secreto correcto (sin CRON_SECRET en el entorno)");
    }
  }

  // 4. Login normal y endpoints con sesión
  const A = new Jar();
  {
    const lc = await loginCheck(A, EMAIL, PASSWORD);
    check("login-check cuenta sin 2FA → needsTotp false", lc.res.status === 200 && lc.body?.needsTotp === false, JSON.stringify(lc.body));
    const s = await signIn(A, EMAIL, PASSWORD);
    check("signIn con credenciales correctas → sesión", s.ok, s.url);
    const m = await me(A);
    check("/api/me autenticado", m?.authenticated === true, JSON.stringify(m).slice(0, 100));
    const r = await req(A, "/api/ranking");
    check("GET /api/ranking con sesión → 200 con ranking", r.res.status === 200 && Array.isArray(r.body?.ranking), `status ${r.res.status}`);
    const rel = await req(A, "/api/releases");
    check("GET /api/releases con sesión → no 401/403", rel.res.status !== 401 && rel.res.status !== 403, `status ${rel.res.status}`);
    const sp = await req(A, "/api/admin/shared-password");
    check("GET /api/admin/shared-password eliminado → 404", sp.res.status === 404, `status ${sp.res.status}`);
    const qa = await req(A, "/api/admin/quick-add", json({ email: "x@y.z", name: "x", accountType: "empresa", roles: ["booking"] }));
    check("POST /api/admin/quick-add eliminado → 404", qa.res.status === 404, `status ${qa.res.status}`);
    const bad = await signIn(new Jar(), EMAIL, PASSWORD + "-mal");
    check("signIn con contraseña incorrecta → sin sesión", !bad.ok, bad.url);
  }

  // 5. Cambiar contraseña mantiene las sesiones abiertas; cerrar todas las cierra
  {
    const B = new Jar();
    await signIn(B, EMAIL, PASSWORD);
    const NEW = PASSWORD + "-tmp1";
    const ch = await req(B, "/api/account/change-password", json({ currentPassword: PASSWORD, newPassword: NEW }));
    check("change-password desde dispositivo B → ok", ch.res.status === 200 && ch.body?.ok === true, JSON.stringify(ch.body));
    const mA = await me(A);
    const mB = await me(B);
    check("Sesión del dispositivo A sigue abierta tras el cambio", mA?.authenticated === true);
    check("Sesión del dispositivo B (el que cambió) sigue abierta", mB?.authenticated === true);
    const old = await signIn(new Jar(), EMAIL, PASSWORD);
    check("Contraseña vieja ya no sirve", !old.ok, old.url);
    const C = new Jar();
    const nw = await signIn(C, EMAIL, NEW);
    check("Contraseña nueva sirve (dispositivo C)", nw.ok, nw.url);
    // Volver a la contraseña original para dejar la cuenta como estaba.
    const back = await req(C, "/api/account/change-password", json({ currentPassword: NEW, newPassword: PASSWORD }));
    check("Restaurar contraseña original → ok", back.res.status === 200 && back.body?.ok === true, JSON.stringify(back.body));
    const lo = await req(C, "/api/account/logout-everywhere", { method: "POST" });
    check("logout-everywhere → ok", lo.res.status === 200 && lo.body?.ok === true, JSON.stringify(lo.body));
    const [a2, b2, c2] = await Promise.all([me(A), me(B), me(C)]);
    check("Tras cerrar todas, A/B/C quedan sin sesión", a2?.authenticated === false && b2?.authenticated === false && c2?.authenticated === false);
    const again = await signIn(new Jar(), EMAIL, PASSWORD);
    check("Se puede volver a entrar con la contraseña original", again.ok, again.url);
    const noauth = await req(null, "/api/account/logout-everywhere", { method: "POST" });
    check("logout-everywhere sin sesión → 401", noauth.res.status === 401, `status ${noauth.res.status}`);
  }

  // 6. 2FA + bloqueo por intentos (cuenta de prueba aparte)
  if (EMAIL_2FA && PASSWORD_2FA) {
    const D = new Jar();
    const s = await signIn(D, EMAIL_2FA, PASSWORD_2FA);
    check("[2FA] login inicial", s.ok, s.url);
    const setup = await req(D, "/api/account/2fa/setup", { method: "POST" });
    check("[2FA] setup devuelve secreto", setup.res.status === 200 && !!setup.body?.secret, `status ${setup.res.status}`);
    if (!setup.body?.secret) {
      console.log("skip  resto de 2FA/bloqueo: no se pudo iniciar sesión con la cuenta de prueba");
      console.log(`\n${results.length - failures}/${results.length} comprobaciones OK`);
      process.exit(1);
    }
    const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.body.secret), digits: 6, period: 30 });
    const confirm = await req(D, "/api/account/2fa/confirm", json({ code: totp.generate() }));
    check("[2FA] confirm devuelve códigos de respaldo", confirm.res.status === 200 && Array.isArray(confirm.body?.backupCodes), JSON.stringify(confirm.body).slice(0, 80));
    const E = new Jar();
    const lc = await loginCheck(E, EMAIL_2FA, PASSWORD_2FA);
    check("[2FA] login-check desde dispositivo nuevo → needsTotp true", lc.body?.needsTotp === true, JSON.stringify(lc.body));
    const noCode = await signIn(E, EMAIL_2FA, PASSWORD_2FA);
    check("[2FA] signIn sin código → rechazado", !noCode.ok, noCode.url);
    // Código del siguiente período: distinto al ya consumido en confirm y
    // dentro de la ventana de validación.
    const nextCode = totp.generate({ timestamp: Date.now() + 30_000 });
    const withCode = await signIn(E, EMAIL_2FA, PASSWORD_2FA, nextCode);
    check("[2FA] signIn con código → sesión", withCode.ok, withCode.url);
    const td = await req(E, "/api/auth/trust-device", { method: "POST" });
    check("[2FA] trust-device deja cookie vpo_td", td.res.status === 200 && E.has(/^vpo_td$/), `status ${td.res.status}`);
    const lc2 = await loginCheck(E, EMAIL_2FA, PASSWORD_2FA);
    check("[2FA] login-check desde dispositivo de confianza → needsTotp false", lc2.body?.needsTotp === false, JSON.stringify(lc2.body));
    const wrongCode = await signIn(new Jar(), EMAIL_2FA, PASSWORD_2FA, "000000");
    check("[2FA] código incorrecto → rechazado", !wrongCode.ok, wrongCode.url);
    const dis = await req(E, "/api/account/2fa/disable", json({ password: PASSWORD_2FA, code: totp.generate() }));
    check("[2FA] disable (restaurar cuenta de prueba) → ok", dis.res.status === 200, JSON.stringify(dis.body));

    // Bloqueo: 5 intentos reales fallidos en 15 min → login-check 429.
    for (let i = 0; i < 5; i++) await signIn(new Jar(), EMAIL_2FA, PASSWORD_2FA + "-mal");
    const locked = await loginCheck(new Jar(), EMAIL_2FA, PASSWORD_2FA);
    check("[Bloqueo] tras 5 intentos fallidos → 429", locked.res.status === 429, `status ${locked.res.status} ${JSON.stringify(locked.body)}`);
    const lockedGood = await signIn(new Jar(), EMAIL_2FA, PASSWORD_2FA);
    check("[Bloqueo] contraseña correcta durante el bloqueo → rechazada", !lockedGood.ok, lockedGood.url);
    console.log(`nota  ${EMAIL_2FA} queda bloqueada ~15 minutos (comportamiento esperado).`);
  } else {
    console.log("skip  2FA y bloqueo (sin SMOKE_2FA_EMAIL / SMOKE_2FA_PASSWORD)");
  }

  console.log(`\n${results.length - failures}/${results.length} comprobaciones OK`);
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error("Error inesperado:", err);
  process.exit(1);
});
