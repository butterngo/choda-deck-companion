// Task reads and the two paid task actions (AC grading, translation) the
// DetailPanel offers from any screen.

import { API_BASE, getJson } from "./fetch";
import { ReviewFailedError, ReviewUnavailableError } from "./review";

// Task status as the adapter reports it (src/core/domain/task-types.ts).
// Declared here rather than beside TaskDetail because more than one
// response shape carries it.
export type TaskStatus = "TODO" | "READY" | "IN-PROGRESS" | "IMPLEMENTED" | "DONE" | "CANCELLED";

// Task detail for DetailPanel (TASK-3593) — mirror of the adapter's GET /tasks/:id
// (src/adapters/companion/task-detail.ts → svc.getTask). Only the fields the
// detail panel renders are declared.
export interface TaskDetail {
  id: string;
  projectId: string;
  parentTaskId: string | null;
  title: string;
  status: TaskStatus;
  priority: string | null;
  labels: string[];
  body: string | null;
  blockedBy: string[];
  // TASK-1748 — provenance. Optional because an older adapter answers without
  // them, and a companion talking to one must render the task rather than
  // crash on a missing key.
  adrs?: ProvenanceAdr[];
  files?: ProvenanceFile[];
  commits?: ProvenanceCommit[];
  filesConfidence?: FilesConfidence;
}

/** How an ADR was linked to the task. `body` is an inference, not a declaration. */
export type AdrMatch = "frontmatter" | "body";

export interface ProvenanceAdr {
  slug: string;
  title: string;
  via: AdrMatch;
}

export interface ProvenanceFile {
  path: string;
  workspaceId: string | null;
  relation: "modifies" | "reference";
  /** False when the path no longer resolves on disk — the row must not link. */
  exists: boolean;
}

export interface ProvenanceCommit {
  raw: string;
  sha: string;
  subject: string;
  workspaceId: string | null;
  sessionId: string;
}

/**
 * `undeterminable` means the task has commits but no recorded file edits: the
 * edits went through a path the hook cannot see, so the empty list is a gap in
 * the record and not a fact about the work.
 */
export type FilesConfidence = "known" | "undeterminable";

export function fetchTask(id: string, signal?: AbortSignal): Promise<TaskDetail> {
  return getJson<TaskDetail>(`/tasks/${encodeURIComponent(id)}`, signal);
}

/** One criterion's verdict from the grader. `suggestion` is text to read, never a write. */
export interface AcVerdict {
  index: number;
  text: string;
  /** TASK-1913 — `unanswered` means the model returned no row for this index. */
  verdict: "ok" | "weak" | "unanswered";
  concern: string | null;
  suggestion: string | null;
}

/** No criteria to grade, or no such task. Not an error worth painting red. */
export class AcNothingToGradeError extends Error {
  constructor() {
    super("no acceptance criteria");
    this.name = "AcNothingToGradeError";
  }
}

/**
 * TASK-1860 — grade a task's acceptance criteria against /choda-plan §3d.
 *
 * Costs money, so it is reached from exactly one place: a button. Never on open,
 * never on a status change. The adapter gives it its own route for the same
 * reason /review has one.
 */
export async function reviewTaskAc(taskId: string, model?: string): Promise<AcVerdict[]> {
  const res = await fetch(`${API_BASE}/tasks/ac-review`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId, ...(model === undefined ? {} : { model }) }),
  });
  if (res.status === 501) throw new ReviewUnavailableError();
  if (res.status === 404) throw new AcNothingToGradeError();
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { kind?: string; error?: string };
    throw new ReviewFailedError(body.kind ?? "api", body.error ?? `grading failed: ${res.status}`);
  }
  return ((await res.json()) as { criteria?: AcVerdict[] }).criteria ?? [];
}

// TASK-2537 — one task's title and body in Vietnamese, from choda-deck's
// POST /tasks/translate (TASK-2536). Costs money, so it is reached from a button
// only, never on open — the same rule as reviewTaskAc above.
export interface TaskTranslation {
  taskId: string;
  title: string;
  body: string;
  sourceHash: string;
  cached: boolean;
  model: string;
}

/** A failed translation, carrying the status so the panel can tell "not set up" from "failed". */
export class TranslateError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "TranslateError";
  }
}

export async function translateTask(taskId: string): Promise<TaskTranslation> {
  const res = await fetch(`${API_BASE}/tasks/translate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new TranslateError(res.status, body.error ?? `translation failed: ${res.status}`);
  }
  return (await res.json()) as TaskTranslation;
}
