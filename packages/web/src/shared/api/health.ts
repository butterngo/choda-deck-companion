// TASK-1159 — the shell's status bar reads /sync/health.

import { getJson, resetAdapterManifest } from "./fetch";

// Mirror of the adapter's GET /sync/health payload (src/adapters/companion).
export interface SyncHealth {
  loopAlive: boolean;
  lastPullAgeSec: number | null;
  jwtState: "refresh" | "static" | "none" | "unknown";
  reachable: boolean;
}

export async function fetchHealth(signal?: AbortSignal): Promise<SyncHealth> {
  try {
    return await getJson<SyncHealth>("/sync/health", signal);
  } catch (err) {
    // The status bar polls this every 10 s, so a failed poll is how the web
    // learns the adapter connection dropped; the one behind it may be another
    // bundle, so its route manifest is read again (TASK-3201).
    resetAdapterManifest();
    throw err;
  }
}
