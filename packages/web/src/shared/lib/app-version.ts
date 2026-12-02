// TASK-3599 — the companion app's version, as the web build sees it.
//
// vite.config.ts defines __APP_VERSION__ from the ROOT package.json — the same
// file electron-builder stamps the app with and app.getVersion() returns — so
// the packaged UI, `pnpm dev` and vitest all carry the version they were built
// from. The web is shipped inside the app, so its build version IS the app version.

declare const __APP_VERSION__: string | undefined;

export const APP_VERSION: string | null =
  typeof __APP_VERSION__ === "string" && __APP_VERSION__.length > 0 ? __APP_VERSION__ : null;

function parse(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** True only when both are x.y.z versions and `a` is strictly newer than `b`. */
export function isNewerVersion(a: string | null | undefined, b: string | null | undefined): boolean {
  const pa = a ? parse(a) : null;
  const pb = b ? parse(b) : null;
  if (!pa || !pb) return false;
  const [a1, a2, a3] = pa;
  const [b1, b2, b3] = pb;
  if (a1 !== b1) return a1 > b1;
  if (a2 !== b2) return a2 > b2;
  return a3 > b3;
}
