// TASK-3598 — the adapter route ids the Improve screen calls (system-design §7).
export const requiredRoutes = [
  "improve.overview",
  "improve.config",
  "improve.run",
  "improve.runDetail",
  "improve.screenshot",
  "improve.approve",
  "improve.reject",
  "status.workspaces",
] as const;
