import { getJson } from "../../shared/api/fetch";

// TASK-2675 — the Today screen, over GET /daily-report (choda-deck TASK-2673).
// Mirrors src/adapters/companion/daily-report.ts and core/domain/daily/focus.ts
// there; computed live by the adapter on every request.
export type ScanState = "ok" | "missing" | "not-a-repo" | "failed";
export type FocusTier = "session" | "in-progress" | "pinned" | "overdue" | "ready" | "due-soon" | "cold";

export interface FocusEntry {
  projectId: string;
  tier: FocusTier;
  focus: {
    id: string;
    title: string;
    status: string;
    priority: string | null;
    dueDate: string | null;
    blockedBy: string[];
  } | null;
  also: { id: string; title: string; priority: string | null }[];
  awaitingClose: { id: string; title: string }[];
  resume: { sessionId: string; resumePoint: string; looseEnds: string[] } | null;
  workspace: { id: string; cwd: string } | null;
}

export interface OutstandingCounts {
  implementedNotDone: number;
  inProgressNoSession: number;
  staleSessions: number;
  overdue: number;
  rawInbox: number;
  dirtyWorkspaces: number;
  unmergedBranches: number;
  openPrs: number;
  unscannedWorkspaces: number;
}

export interface OutstandingItem {
  kind: string;
  id: string;
  title: string;
  at: string | null;
  workspaceId: string | null;
}

export interface DailyReport {
  date: string;
  generatedAt: string;
  yesterday: {
    date: string;
    statusChanges: { taskId: string; projectId: string | null; title: string | null; from: string; to: string; at: string }[];
    sessionsEnded: { sessionId: string; taskId: string | null; projectId: string; endedAt: string; resumePoint: string | null }[];
    totals: { toDone: number; toImplemented: number; sessionsEnded: number };
  };
  today: { date: string; focus: FocusEntry[] };
  outstanding: {
    totals: OutstandingCounts;
    projects: { projectId: string | null; counts: OutstandingCounts; oldestAt: string | null; items: OutstandingItem[] }[];
  };
  coverage: {
    total: number;
    scanned: number;
    /** ISO time of the git scan these numbers come from (TASK-2704). Absent from an older adapter. */
    scannedAt?: string;
    workspaces: { id: string; projectId: string; cwd: string; state: ScanState; reason: string | null; prs: "ok" | "unknown" }[];
  };
}

/** `fresh` asks the adapter to scan git now instead of serving its cached scan (TASK-2705). */
export function fetchDailyReport(signal?: AbortSignal, opts: { fresh?: boolean } = {}): Promise<DailyReport> {
  return getJson<DailyReport>(opts.fresh ? "/daily-report?fresh=1" : "/daily-report", signal);
}
