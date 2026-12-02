// TASK-3598 — the adapter route ids the Today screen calls (system-design §7).
// Checked against GET /healthz on connect; a missing one turns this screen into
// its capability-gap state and names the id in the Shell's banner.
export const requiredRoutes = ["today.dailyReport"] as const;
