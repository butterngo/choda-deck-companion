// TASK-3598 — the adapter route ids the Meetings screen calls (system-design §7).
export const requiredRoutes = [
  "meetings.list",
  "meetings.chunk",
  "meetings.finalize",
  "meetings.transcribe",
  "meetings.noteDraft",
  "meetings.files",
  "meetings.removeAudio",
  "meetings.rename",
  "meetings.remove",
  "meetings.models",
  "capture.submit",
  "capture.artifact",
  "status.projects",
  "status.workspaces",
] as const;
