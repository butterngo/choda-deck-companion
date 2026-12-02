// TASK-3598 — renders a screen, or its capability-gap state when the connected
// adapter's manifest lacks one of the route ids the screen calls. Wrapped around
// each route element by the router, so a feature needs no code for it.
//
// While the manifest is loading, unreadable or pre-manifest, the screen renders:
// only a manifest that positively omits an id gates it.

import type { ReactNode } from "react";
import { useMissingRoutes } from "../hooks/use-adapter-manifest";
import { CapabilityGap } from "./state/CapabilityGap";

export function RouteGate({
  title,
  routes,
  children,
}: {
  title: string;
  routes: readonly string[];
  children: ReactNode;
}): React.JSX.Element {
  const missing = useMissingRoutes(routes);
  if (missing.length > 0) return <CapabilityGap title={title} missing={missing} />;
  return <>{children}</>;
}
