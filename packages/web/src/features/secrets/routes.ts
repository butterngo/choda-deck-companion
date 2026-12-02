// TASK-3598 — the adapter route ids the Secrets screen calls (system-design §7).
// The secrets themselves go through the preload bridge, not the adapter; only
// the workspace list does.
export const requiredRoutes = ["status.workspaces"] as const;
