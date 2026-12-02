// TASK-1159 AC-1 — the companion talks to EXACTLY ONE API: the laptop REST
// adapter, reached same-origin via the `/api` dev proxy (vite.config.ts) or a
// reverse proxy in prod. There is intentionally no remote/OAuth base here — the
// laptop's sync engine owns laptop↔remote, and no credential ever reaches the
// browser. The companion-web-shell test asserts no `mcp.choda.dev` reference
// exists anywhere in src, so this stays the only API surface.
//
// TASK-3597 — the fetch wrapper every feature's api.ts goes through, the error
// types more than one feature raises, and the adapter's route manifest
// (system-design §5). Feature calls live in features/<name>/api.ts.

export const API_BASE = "/api";

// The remote pod must never be addressed from web code. Exported so a test can
// assert it and so any accidental future use is a visible, named violation.
export const FORBIDDEN_REMOTE_HOST = "mcp.choda.dev";

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return (await res.json()) as T;
}

export async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null) as { error?: string } | null;
    throw new Error(detail?.error ?? `HTTP ${res.status} for ${path}`);
  }
  return (await res.json()) as T;
}

// TASK-3201 — mirror of the adapter's GET /healthz: the ids of every route it
// serves (`runs.agents`, …), the bundle it was launched from and its pid.
export interface AdapterManifest {
  /** null when the adapter predates the manifest: nothing is known, so nothing is refused. */
  routes: string[] | null;
  bundle: string | null;
  pid: number | null;
}

let manifest: Promise<AdapterManifest> | null = null;

/** Forget the cached manifest; the next guarded call reads /healthz again. */
export function resetAdapterManifest(): void {
  manifest = null;
}

/**
 * The adapter's route manifest, read once per adapter connection. A failed read
 * is not cached, so a call made while the adapter is down asks again next time.
 */
export function fetchAdapterManifest(): Promise<AdapterManifest> {
  if (manifest) return manifest;
  const pending = getJson<Partial<AdapterManifest>>("/healthz").then((body) => ({
    routes: Array.isArray(body.routes) ? body.routes : null,
    bundle: typeof body.bundle === "string" ? body.bundle : null,
    pid: typeof body.pid === "number" ? body.pid : null,
  }));
  manifest = pending;
  pending.catch(() => {
    if (manifest === pending) manifest = null;
  });
  return pending;
}

/**
 * Refuse a call the adapter has said it cannot answer. Returns whether the
 * manifest confirmed the route: true means a 404 from it is the route's own.
 * An unreadable or pre-manifest /healthz confirms nothing and refuses nothing —
 * the call goes ahead as it did before the manifest existed.
 */
export async function requireRoute(routeId: string): Promise<boolean> {
  let routes: string[] | null;
  try {
    routes = (await fetchAdapterManifest()).routes;
  } catch {
    return false;
  }
  if (routes === null) return false;
  if (!routes.includes(routeId)) throw new AdapterRouteMissingError(routeId);
  return true;
}

/**
 * TASK-1799 — the adapter is older than this route.
 *
 * The companion talks to a VENDORED adapter bundle that refreshes only at
 * release (INBOX-1888), so a released app WILL meet an adapter that has never
 * heard of a route added after it was vendored. TASK-3201: the adapter's
 * `/healthz` lists the route ids it serves, and `requireRoute` raises this
 * error from that list, before the call — `route` is the id, e.g. `runs.agents`.
 *
 * Carried as its own error type for the same reason as BinaryFileError:
 * "your app is behind" and "that symbol has no declaration" are different
 * facts, and telling the reader the second when the first is true blames the
 * code for the client's age.
 */
export class AdapterRouteMissingError extends Error {
  constructor(readonly route: string) {
    super(`this adapter has no ${route} route`);
    this.name = "AdapterRouteMissingError";
  }
}

/** The other 404: the route exists, the workspace does not. */
export class UnknownWorkspaceError extends Error {
  constructor(readonly workspaceId: string) {
    super(`no workspace ${workspaceId}`);
    this.name = "UnknownWorkspaceError";
  }
}
