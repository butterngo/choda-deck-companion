// TASK-3598 — the adapter route ids the decide screen calls (system-design §7).
// `today.attention` is the adapter's id for GET /attention, which this screen reads.
export const requiredRoutes = [
  "decide.pending",
  "decide.convert",
  "decide.archive",
  "today.attention",
] as const;
