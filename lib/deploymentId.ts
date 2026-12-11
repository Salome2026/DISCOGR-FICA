// Un id por deploy. En Vercel cada deploy tiene su VERCEL_DEPLOYMENT_ID
// (presente en build y en runtime, así que el valor que Next hornea en el
// HTML coincide con el que devuelve /api/version). Fuera de Vercel cae al
// SHA del commit o a "dev", donde la auto-actualización simplemente no
// aplica (siempre coincide consigo misma).
export const DEPLOYMENT_ID: string =
  process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "dev";
