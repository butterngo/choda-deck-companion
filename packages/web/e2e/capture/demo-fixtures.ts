import type { Fixtures } from "../adapter-mock.ts";

// TASK-3774 — the DEMO adapter the proof capture screenshots. Every project,
// workspace, task and title here is invented, so a frame can go into a public
// video: nothing is read from a real data dir, and `capture:check` proves no
// deny-listed name ever slips in.

const ROUTE_IDS = [
  "today.attention", "today.dailyReport", "status.projects", "status.workspaces",
  "decide.pending", "decide.convert", "decide.archive",
  "runs.list", "runs.deployChecks", "runs.deployCheckSet", "runs.workspaceDoc", "runs.commit",
  "runs.agents", "runs.processes", "secrets.copy",
  "capture.submit", "capture.artifact",
  "meetings.list", "meetings.chunk", "meetings.finalize", "meetings.transcribe", "meetings.noteDraft",
  "meetings.files", "meetings.removeAudio", "meetings.rename", "meetings.remove", "meetings.models",
  "improve.overview", "improve.config", "improve.run", "improve.runDetail", "improve.screenshot",
  "improve.approve", "improve.reject",
];
// Listed by hand, not imported from src/feature-routes: node's type stripping
// cannot resolve src's extensionless imports. A missing id only shows a banner.

const WORKSPACES = [
  { id: "garden-planner", projectId: "garden-planner", label: "garden-planner", cwd: "C:\\dev\\garden-planner", archivedAt: null },
  { id: "home-budget", projectId: "home-budget", label: "home-budget", cwd: "C:\\dev\\home-budget", archivedAt: null },
  { id: "photo-book", projectId: "photo-book", label: "photo-book", cwd: "C:\\dev\\photo-book", archivedAt: null },
  { id: "reading-log", projectId: "reading-log", label: "reading-log", cwd: "C:\\dev\\reading-log", archivedAt: null },
];

const item = (id: string, title: string, status: string, ticked: number, total: number, commit: string | null) => ({
  id,
  title,
  status,
  ac: { ticked, total, humanOpen: [] },
  commit,
  tests: commit ? { passed: [`${id.toLowerCase()}.test.ts`], skipped: [] } : null,
  activeSince: status === "IN-PROGRESS" ? "2026-12-07T08:40:00Z" : null,
  deps: [],
});

const RUNS = {
  runs: [
    {
      goal: { id: "TASK-101", title: "Watering reminders by season", status: "IN-PROGRESS", projectId: "garden-planner" },
      project: { id: "garden-planner", name: "garden-planner" },
      state: "running",
      stage: "working",
      failedAt: null,
      prUrls: [],
      items: [
        item("TASK-102", "Store a watering schedule per bed", "DONE", 3, 3, "a1b2c3d"),
        item("TASK-103", "Shift the schedule when the season changes", "IN-PROGRESS", 1, 3, null),
        item("TASK-104", "Show tomorrow's beds on the home screen", "TODO", 0, 2, null),
      ],
      notices: [],
      lastActivityAt: "2026-12-07T09:10:00Z",
      feature: { slug: "watering-reminders", title: "Watering reminders", why: "Beds dry out when nobody remembers.", missing: false },
      report: null,
      deploy: null,
      waiting: null,
    },
    {
      goal: { id: "TASK-201", title: "Monthly budget report", status: "IMPLEMENTED", projectId: "home-budget" },
      project: { id: "home-budget", name: "home-budget" },
      state: "waiting-merge",
      stage: "pr-opened",
      failedAt: null,
      prUrls: ["https://example.invalid/home-budget/pull/12"],
      items: [
        item("TASK-202", "Group spending by category", "DONE", 2, 2, "d4e5f6a"),
        item("TASK-203", "Export the month as a one-page PDF", "DONE", 3, 3, "b7c8d9e"),
      ],
      notices: [],
      lastActivityAt: "2026-12-06T17:30:00Z",
      feature: null,
      report: null,
      deploy: null,
      waiting: null,
    },
    {
      goal: { id: "TASK-301", title: "Book layout from an album", status: "DONE", projectId: "photo-book" },
      project: { id: "photo-book", name: "photo-book" },
      state: "finished",
      stage: "done",
      failedAt: null,
      prUrls: [],
      items: [item("TASK-302", "Pick two photos per spread", "DONE", 2, 2, "f0e1d2c")],
      notices: [],
      lastActivityAt: "2026-12-05T11:00:00Z",
      feature: null,
      report: null,
      deploy: null,
      waiting: null,
    },
  ],
  otherNotices: [],
};

const PENDING = {
  items: [
    {
      id: "INBOX-501",
      source: "improve",
      workspaceId: "reading-log",
      title: "Show how many pages are left in the current book",
      content: "[improve:reading-log] Show how many pages are left in the current book\n\nThe list shows titles only; a page count helps pick what to read tonight.",
      createdAt: "2026-12-07T07:30:00Z",
    },
    {
      id: "INBOX-502",
      source: "loop",
      workspaceId: "home-budget",
      title: "🟢 PR ready: Monthly budget report",
      content: "[loop:home-budget] 🟢 PR ready: Monthly budget report\n\nTwo items done, all tests green.",
      createdAt: "2026-12-06T17:30:00Z",
    },
    {
      id: "INBOX-503",
      source: "improve",
      workspaceId: "garden-planner",
      title: "Group beds by sun and shade",
      content: "[improve:garden-planner] Group beds by sun and shade",
      createdAt: "2026-12-06T09:00:00Z",
    },
  ],
};

/** The committed demo fixture set: adapter path → JSON body. */
export const DEMO_FIXTURES: Fixtures = {
  "/healthz": { routes: ROUTE_IDS, bundle: "demo", pid: 4242 },
  "/sync/health": { loopAlive: true, lastPullAgeSec: 3, jwtState: "none", reachable: true },
  "/workspaces": { workspaces: WORKSPACES },
  "/runs": RUNS,
  "/runs/TASK-101/deploy-checks": { qc: {}, prod: {} },
  "/runs/TASK-201/deploy-checks": { qc: {}, prod: {} },
  "/runs/TASK-301/deploy-checks": { qc: {}, prod: {} },
  "/agents": { agents: [], unreadable: 0 },
  ...Object.fromEntries(
    WORKSPACES.map((w) => [`/processes?workspaceId=${w.id}`, { processes: [], expectedPorts: [] }]),
  ),
  "/inbox/pending": PENDING,
  "/attention": { sessions: [] },
};
