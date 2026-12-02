// TASK-3598 — every feature's required adapter route ids, in one table, for the
// two app-root consumers: the router gates each screen on its own list, and the
// Shell's banner names whatever the connected adapter lacks across all of them.
// App root, not a feature, so it may import each feature's routes.ts.

import { requiredRoutes as today } from "./features/today/routes";
import { requiredRoutes as decide } from "./features/decide/routes";
import { requiredRoutes as runs } from "./features/runs/routes";
import { requiredRoutes as capture } from "./features/capture/routes";
import { requiredRoutes as meetings } from "./features/meetings/routes";
import { requiredRoutes as secrets } from "./features/secrets/routes";
import { requiredRoutes as improve } from "./features/improve/routes";

export const FEATURE_ROUTES = { today, decide, runs, capture, meetings, secrets, improve } as const;

/** Every id any screen needs, once each, in feature order. */
export const ALL_REQUIRED_ROUTES: readonly string[] = [
  ...new Set(Object.values(FEATURE_ROUTES).flat()),
];
