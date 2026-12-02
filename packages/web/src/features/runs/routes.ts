// TASK-3598 — the adapter route ids the Runs screen calls (system-design §7).
//
// Not listed: `runs.agents` and `runs.processes`. The Live section already
// guards each with requireRoute (TASK-3201) and degrades inside its own panel,
// so an adapter without them must not take the whole screen away.
export const requiredRoutes = [
  "runs.list",
  "runs.deployChecks",
  "runs.deployCheckSet",
  "runs.workspaceDoc",
  "runs.commit",
  "secrets.copy",
] as const;
