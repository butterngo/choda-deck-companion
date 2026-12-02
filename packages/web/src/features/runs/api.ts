import { API_BASE, getJson, requireRoute, UnknownWorkspaceError } from "../../shared/api/fetch";

/**
 * The adapter answers 415 for a binary file (TASK-1787). Carried as its own
 * error type for the same reason as WorkspaceFolderMissingError: "this file
 * cannot be shown as text" and "this request failed" are different facts, and
 * only one of them means something is broken.
 */
export class BinaryFileError extends Error {
  constructor(readonly path: string) {
    super(`binary file is not served as text: ${path}`);
    this.name = "BinaryFileError";
  }
}

/** A document plus what a save has to send back to prove it read this version. */
export interface WorkspaceDocContent {
  text: string;
  /** sha256 of the BYTES on disk, from the response's etag. Null on an old adapter. */
  etag: string | null;
}

/**
 * TASK-1937 — read the document as BYTES, not through `res.text()`.
 *
 * `Response.text()` strips a leading BOM. A client that decodes that way hands
 * back a file it has already altered, and the server — which is deliberately
 * byte-exact — faithfully writes the alteration. `git diff` then shows the whole
 * file as modified with the real edit buried inside it. TASK-1849 recorded this
 * hazard; this is the reader that respects it.
 */
export async function fetchWorkspaceDoc(
  workspaceId: string,
  path: string,
  signal?: AbortSignal
): Promise<WorkspaceDocContent> {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(
    `${API_BASE}/workspace-docs/${encodeURIComponent(workspaceId)}/${encoded}`,
    { signal }
  );
  if (res.status === 415) throw new BinaryFileError(path);
  if (!res.ok) throw new Error(`GET /workspace-docs/:id/:path failed: ${res.status}`);
  const bytes = await res.arrayBuffer();
  return {
    text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
    etag: res.headers.get("etag"),
  };
}

// TASK-1779/1782 — a workspace's git history. Mirror of the adapter's
// GET /workspaces/:id/commits (src/adapters/companion).
export interface WorkspaceCommit {
  sha: string;
  shortSha: string;
  /** ISO 8601 with offset, as git reports it. */
  authorDate: string;
  subject: string;
  /** Every TASK-id in the subject, deduped. Empty means nobody tagged it. */
  taskIds: string[];
}

/**
 * The adapter could not read git for this workspace — the cwd is gone, or it is
 * not a repository. Carried as its own error type for the same reason as
 * WorkspaceFolderMissingError: `isError` alone would collapse it into "the
 * request failed", and an audit view has to say which. It must never surface as
 * an empty commit list, which would read as "this repo has no history".
 */
/** TASK-1784 — how attached a commit is to this repo's refs. */
export type CommitReachability = "default-branch" | "branch-only" | "unreachable";

/** TASK-1791 — one line of a unified diff, carrying its real file line numbers. */
export interface DiffLine {
  kind: "add" | "del" | "ctx";
  text: string;
  /** Line number in the OLD file. Null on an added line. */
  oldNo: number | null;
  /** Line number in the NEW file. Null on a removed line. */
  newNo: number | null;
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Text after the second `@@` — git fills it with the enclosing symbol. */
  header: string;
  lines: DiffLine[];
}

export interface CommitFileStat {
  path: string;
  /**
   * Present only when the adapter was asked for a patch AND is new enough to
   * serve one. Three distinct states, and collapsing any two of them tells the
   * reader something untrue:
   *   undefined — this adapter does not serve diffs (vendored bundle lags)
   *   null      — the patch was not produced; `omitted` says why
   *   Hunk[]    — the actual changed lines
   */
  hunks?: DiffHunk[] | null;
  omitted?: "binary" | "too-large" | "no-patch";
  /** The cap the adapter applied, in bytes. Present only with `too-large`. */
  capBytes?: number;
  /** Set only on a rename. */
  oldPath?: string;
  /** null for a binary file — git reports `-`, and 0 would say it did not change. */
  insertions: number | null;
  deletions: number | null;
  binary: boolean;
}

export interface WorkspaceCommitDetail extends WorkspaceCommit {
  body: string;
  files: CommitFileStat[];
  reachability: CommitReachability;
  /**
   * TASK-2560 — the commit on GitHub. Absent from an adapter older than that
   * task (the vendored bundle lags a release); null for a non-GitHub origin.
   */
  webUrl?: string | null;
}

/**
 * TASK-1792 — always asks for the patch.
 *
 * `patch=1` is sent unconditionally. An adapter predating TASK-1791 ignores it
 * and answers without `hunks`, which the panel reports as "this adapter does
 * not serve diffs" rather than as an empty diff. That degradation is why the
 * adapter took a param instead of a new route (INBOX-1888).
 */
export function fetchWorkspaceCommit(
  workspaceId: string,
  sha: string,
  signal?: AbortSignal
): Promise<WorkspaceCommitDetail> {
  return getJson<WorkspaceCommitDetail>(
    `/workspaces/${encodeURIComponent(workspaceId)}/commits/${encodeURIComponent(sha)}?patch=1`,
    signal
  );
}

// TASK-2532 — one record per /choda-autopilot or /choda-burn-backlog run, from
// choda-deck's GET /runs (TASK-2531, TASK-2535): the goal, its items with
// commit / AC / tests, the run's lifecycle stage and every notice it filed,
// dismissed ones included.
export type RunState = "running" | "finished" | "halted" | "waiting-merge" | "idle";
export type RunStage = "started" | "working" | "pr-opened" | "merged" | "done";

export interface RunNotice {
  id: string;
  workspaceId: string | null;
  kind: "started" | "finished" | "blocked" | "decision" | "ready" | "other";
  title: string;
  content: string;
  createdAt: string;
  /** raw = still on the decide screen; archived = dismissed there. */
  status: string;
}

export interface RunItem {
  id: string;
  title: string;
  status: string;
  ac: { ticked: number; total: number; humanOpen: string[] };
  commit: string | null;
  /**
   * TASK-2560 — every commit of every session on the item, newest first, each
   * with the workspace it lives in. Absent from an older adapter, where only
   * `commit` is served.
   */
  commits?: RunCommit[];
  tests: { passed: string[]; skipped: string[] } | null;
  activeSince: string | null;
  deps: string[];
  /**
   * TASK-2597 — each criterion with how it was proven, the item's sequence
   * diagram and the coverage count. Absent from an adapter older than that
   * task; the expansion then stays as it was.
   */
  acs?: RunAc[];
  sequence?: RunSequence;
  coverage?: RunCoverage;
}

export type RunAcState = "covered" | "weak" | "open" | "human";

export interface RunAc {
  index: number;
  text: string;
  tag: "test" | "command" | "grep" | "human" | null;
  checked: boolean;
  method: string | null;
  ref: string | null;
  evidence: string | null;
  state: RunAcState;
}

export type RunSequence = { mermaid: string } | { na: string } | null;

export interface RunCoverage {
  covered: number;
  weak: number;
  open: number;
  human: number;
  total: number;
}

export interface RunCommit {
  sha: string;
  subject: string;
  workspaceId: string | null;
  sessionId: string;
}

export interface Run {
  goal: { id: string; title: string; status: string; projectId: string };
  project: { id: string; name: string };
  state: RunState;
  stage: RunStage;
  failedAt: RunStage | null;
  prUrls: string[];
  items: RunItem[];
  notices: RunNotice[];
  lastActivityAt: string;
  /**
   * TASK-2590 — the feature the goal realizes. Absent from an adapter older
   * than that task (the vendored bundle lags a release); null when the goal is
   * linked to no feature.
   */
  feature?: RunFeature | null;
  /**
   * TASK-2601 — the goal's test report (`choda-deck run report`). Absent from an
   * adapter older than that task; null when the goal has no report file.
   */
  report?: RunReport | null;
  /**
   * TASK-2607 — the goal's deploy checklist (`choda-deck deploy scan`). Absent
   * from an older adapter; null when the goal has no checklist file.
   */
  deploy?: RunDeploy | null;
  /**
   * TASK-2858 — the run's Claude Code session is waiting on Butter (adapter
   * TASK-2857). Absent from an older adapter; null when nothing waits.
   */
  waiting?: RunWaiting | null;
}

export interface RunWaiting {
  sessionId: string;
  since: string;
}

export type DeployPhase = "before" | "deploy" | "after";
export type DeployEnv = "qc" | "prod";

export interface DeployItem {
  key: string;
  phase: DeployPhase;
  kind: "sql" | "migration" | "config" | "endpoint" | "manual";
  title: string;
  why: string;
  workspaceId: string | null;
  file?: string;
  copy?: string;
  /** Present on secret-looking config keys: where the value lives, or null = ask Butter. */
  secret?: { file: string; field: string } | null;
}

export interface RunDeploy {
  path: string;
  workspaceId: string;
  /** Null when the checklist's frontmatter does not parse. */
  items: DeployItem[] | null;
}

export interface DeployCheckEntry {
  doneBy: string;
  doneAt: string;
  note: string | null;
}

export type DeployChecks = Record<DeployEnv, Record<string, DeployCheckEntry>>;

/** TASK-2605 — the ticks of a goal's checklist, per environment. */
export async function fetchDeployChecks(goalId: string, signal?: AbortSignal): Promise<DeployChecks> {
  const res = await fetch(`${API_BASE}/runs/${encodeURIComponent(goalId)}/deploy-checks`, { signal });
  if (!res.ok) throw new Error(`GET deploy-checks failed: ${res.status}`);
  return (await res.json()) as DeployChecks;
}

export async function setDeployCheck(
  goalId: string,
  body: { env: DeployEnv; itemKey: string; done: boolean },
): Promise<DeployChecks> {
  const res = await fetch(`${API_BASE}/runs/${encodeURIComponent(goalId)}/deploy-checks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`POST deploy-checks failed: ${res.status}`);
  return (await res.json()) as DeployChecks;
}

/**
 * TASK-2607 — a secret's value, for the clipboard only. The caller writes it to
 * the clipboard and drops it: never into state, the DOM or a log.
 */
export async function fetchSecretForClipboard(ref: { workspaceId: string; file: string; field: string }): Promise<string> {
  const res = await fetch(`${API_BASE}/secrets/copy`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(ref),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`POST /secrets/copy failed: ${res.status}`);
  return ((await res.json()) as { value: string }).value;
}

export interface RunSmokeCheck {
  name: string;
  call: string;
  expect: string;
  got: string;
  ok: boolean;
}

export type RunSmoke =
  | { env: "qc" | "local"; base: string; build: string; ranAt: string; checks: RunSmokeCheck[]; data: unknown[] }
  | { na: string };

/** The report file's frontmatter, as TASK-2600 writes it. */
export interface RunReportSummary {
  goal: string;
  generatedAt: string;
  suite: { passed: number; skipped: number; failed: number } | null;
  /** TASK-2637 — one suite per repo; absent on a report written before it. */
  suites?: { workspaceId: string; passed: number; skipped: number; failed: number }[];
  testsAdded: number;
  unreadableCommits: string[];
  ac: RunCoverage;
  smoke: RunSmoke | null;
  regression: { task: string; title: string }[];
}

export interface RunReport {
  /** Relative to the workspace cwd; read with fetchWorkspaceDoc(workspaceId, path). */
  path: string;
  workspaceId: string;
  /** Null when the file's frontmatter does not parse. */
  summary: RunReportSummary | null;
}

export interface RunFeature {
  slug: string;
  title: string;
  why: string | null;
  missing: boolean;
}

export interface RunsPayload {
  runs: Run[];
  otherNotices: RunNotice[];
}

export function fetchRuns(signal?: AbortSignal): Promise<RunsPayload> {
  return getJson<RunsPayload>("/runs", signal);
}

// TASK-2861 — the Runs screen's Live section: GET /agents (adapter TASK-2855)
// and GET /processes (TASK-2856). Both are local reads polled while the screen
// is open. Whether the adapter has the route at all comes from its /healthz
// manifest (TASK-3201), so a 404 from a confirmed route is the route's own.

export interface LiveAgent {
  sessionId: string;
  pid: number;
  name: string;
  cwd: string;
  workspaceId: string | null;
  kind: string;
  status: string;
  since: string | null;
  lastActivityAt: string | null;
  lastTool: string | null;
  subagents: number;
}

export interface AgentsPayload {
  agents: LiveAgent[];
  unreadable: number;
}

export interface LiveProcess {
  pid: number;
  ppid: number;
  name: string;
  cmdline: string;
  memoryMb: number;
  ports: number[];
}

export interface ExpectedPort {
  port: number;
  project: string;
  listening: boolean;
}

export interface ProcessesPayload {
  processes: LiveProcess[];
  expectedPorts: ExpectedPort[];
}

/** The adapter's own 5 s timer fired while listing processes (504). */
export class ProcessListTimeoutError extends Error {
  constructor() {
    super("process list timed out");
    this.name = "ProcessListTimeoutError";
  }
}

function liveError(res: Response, path: string, confirmed: boolean, workspaceId?: string): Error {
  if (res.status === 504) return new ProcessListTimeoutError();
  // /processes 404s only for a workspace it does not know; trusted only once the
  // manifest confirmed the route, since an older adapter's 404 says neither.
  if (res.status === 404 && confirmed && workspaceId !== undefined) {
    return new UnknownWorkspaceError(workspaceId);
  }
  return new Error(`GET ${path} failed: ${res.status}`);
}

export async function fetchAgents(signal?: AbortSignal): Promise<AgentsPayload> {
  const confirmed = await requireRoute("runs.agents");
  const res = await fetch(`${API_BASE}/agents`, { signal });
  if (!res.ok) throw liveError(res, "/agents", confirmed);
  const body = (await res.json()) as Partial<AgentsPayload>;
  if (!Array.isArray(body.agents)) throw new Error("unexpected /agents payload");
  return body as AgentsPayload;
}

export async function fetchProcesses(workspaceId: string, signal?: AbortSignal): Promise<ProcessesPayload> {
  const confirmed = await requireRoute("runs.processes");
  const res = await fetch(`${API_BASE}/processes?workspaceId=${encodeURIComponent(workspaceId)}`, { signal });
  if (!res.ok) throw liveError(res, "/processes", confirmed, workspaceId);
  const body = (await res.json()) as Partial<ProcessesPayload>;
  if (!Array.isArray(body.processes) || !Array.isArray(body.expectedPorts)) {
    throw new Error("unexpected /processes payload");
  }
  return body as ProcessesPayload;
}
