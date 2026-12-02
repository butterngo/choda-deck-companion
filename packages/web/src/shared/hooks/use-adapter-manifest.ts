// TASK-3598 — the adapter's /healthz route manifest as a query, shared by the
// Shell's banner and every screen's gate under one key, so it is one read.
//
// fetchAdapterManifest caches per adapter connection and fetchHealth forgets
// that cache when a poll fails, so re-asking on the health cadence costs no
// request while connected and re-reads /healthz after a reconnect.

import { useQuery } from "@tanstack/react-query";
import { fetchAdapterManifest } from "../api/fetch";
import { missingRoutes } from "../lib/route-manifest";
import { HEALTH_POLL_MS } from "./use-health";

export const MANIFEST_KEY = ["adapter-manifest"] as const;

/** The ids of `required` the connected adapter lacks; empty while unknown. */
export function useMissingRoutes(required: readonly string[]): string[] {
  const q = useQuery({
    queryKey: MANIFEST_KEY,
    queryFn: () => fetchAdapterManifest(),
    refetchInterval: HEALTH_POLL_MS,
  });
  return missingRoutes(required, q.data?.routes);
}
