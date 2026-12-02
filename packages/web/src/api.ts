// TASK-1159 — thin fetch client over the laptop REST adapter (TASK-1158).
// The shell needs /sync/health for the status bar; every screen's reads and
// writes go against this same single base. TASK-3593 removed the functions of
// the cut screens (system-design §5).

import { API_BASE } from "./config";

// Mirror of the adapter's GET /sync/health payload (src/adapters/companion).
export interface SyncHealth {
  loopAlive: boolean;
  lastPullAgeSec: number | null;
  jwtState: "refresh" | "static" | "none" | "unknown";
  reachable: boolean;
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return (await res.json()) as T;
}

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null) as { error?: string } | null;
    throw new Error(detail?.error ?? `HTTP ${res.status} for ${path}`);
  }
  return (await res.json()) as T;
}

export async function fetchHealth(signal?: AbortSignal): Promise<SyncHealth> {
  try {
    return await getJson<SyncHealth>("/sync/health", signal);
  } catch (err) {
    // The status bar polls this every 10 s, so a failed poll is how the web
    // learns the adapter connection dropped; the one behind it may be another
    // bundle, so its route manifest is read again (TASK-3201).
    resetAdapterManifest();
    throw err;
  }
}

// TASK-3201 — mirror of the adapter's GET /healthz: the ids of every route it
// serves (`runs.agents`, …), the bundle it was launched from and its pid.
export interface AdapterManifest {
  /** null when the adapter predates the manifest: nothing is known, so nothing is refused. */
  routes: string[] | null;
  bundle: string | null;
  pid: number | null;
}

let manifest: Promise<AdapterManifest> | null = null;

/** Forget the cached manifest; the next guarded call reads /healthz again. */
export function resetAdapterManifest(): void {
  manifest = null;
}

/**
 * The adapter's route manifest, read once per adapter connection. A failed read
 * is not cached, so a call made while the adapter is down asks again next time.
 */
export function fetchAdapterManifest(): Promise<AdapterManifest> {
  if (manifest) return manifest;
  const pending = getJson<Partial<AdapterManifest>>("/healthz").then((body) => ({
    routes: Array.isArray(body.routes) ? body.routes : null,
    bundle: typeof body.bundle === "string" ? body.bundle : null,
    pid: typeof body.pid === "number" ? body.pid : null,
  }));
  manifest = pending;
  pending.catch(() => {
    if (manifest === pending) manifest = null;
  });
  return pending;
}

/**
 * Refuse a call the adapter has said it cannot answer. Returns whether the
 * manifest confirmed the route: true means a 404 from it is the route's own.
 * An unreadable or pre-manifest /healthz confirms nothing and refuses nothing —
 * the call goes ahead as it did before the manifest existed.
 */
export async function requireRoute(routeId: string): Promise<boolean> {
  let routes: string[] | null;
  try {
    routes = (await fetchAdapterManifest()).routes;
  } catch {
    return false;
  }
  if (routes === null) return false;
  if (!routes.includes(routeId)) throw new AdapterRouteMissingError(routeId);
  return true;
}

// TASK-1498 — send a captured/pasted image to a NEW conversation via the shared
// capture bridge (POST /capture, kind:image). The dispatcher writes the image to
// artifacts/ and opens a conversation whose title is payload.title. The bridge
// token is injected by the proxy (TASK-1503), never sent from here. sourceUrl is
// required + non-empty by the contract; the companion has no originating page, so
// it sends a stable marker.
export interface CaptureResult {
  id: string;
  destination: string;
}

export const COMPANION_CAPTURE_SOURCE = "companion-capture";

export function sendImageToConversation(
  args: { dataUrl: string; projectId: string; title: string },
): Promise<CaptureResult> {
  return postJson<CaptureResult>("/capture", {
    kind: "image",
    destination: "conversation",
    payload: { dataUrl: args.dataUrl, projectId: args.projectId, title: args.title },
    sourceUrl: COMPANION_CAPTURE_SOURCE,
  });
}

// TASK-1995 — send one meeting action item to the inbox (POST /capture,
// kind:text, destination:inbox). Nothing is sent automatically: the dispatcher
// is the same bridge the extension uses, and the row it writes is a raw inbox
// item, so an accidental send is real work someone has to triage away.
//
// projectId is required by the dispatcher's parseTarget, not optional here.
export function sendTextToInbox(args: { text: string; projectId: string }): Promise<CaptureResult> {
  return postJson<CaptureResult>("/capture", {
    kind: "text",
    destination: "inbox",
    payload: { text: args.text, projectId: args.projectId },
    sourceUrl: COMPANION_CAPTURE_SOURCE,
  });
}

/**
 * TASK-2003 — delete a meeting's audio and keep its transcript. Destructive and
 * irreversible, so the caller is expected to have confirmed with the user first;
 * this function does not ask.
 */
export async function deleteMeetingAudio(id: string): Promise<{ freedBytes: number }> {
  const res = await fetch(`${API_BASE}/meetings/${encodeURIComponent(id)}/audio`, {
    method: "DELETE",
  });
  const body = (await res.json().catch(() => ({}))) as { freedBytes?: number; error?: string };
  if (!res.ok) throw new Error(body.error ?? `deleting audio failed: ${res.status}`);
  return { freedBytes: body.freedBytes ?? 0 };
}

/**
 * TASK-2043 — rename a meeting. `title: null` clears it and the row falls back
 * to its timestamp.
 *
 * Telling "this adapter has no rename" from "this meeting is gone" takes care,
 * because the two adapters answer DIFFERENTLY and neither answer is obviously
 * one or the other:
 *
 *   - An adapter predating the route has no one-segment branch, so PATCH
 *     /meetings/:id falls through to its catch-all and answers **400** with
 *     `expected /meetings/<id>/chunk or /meetings/<id>/finalize`.
 *   - An adapter that HAS the route answers 404 only when the directory is
 *     really absent, and 400 only when it rejected the title.
 *
 * So 404 means the meeting is gone — never a stale build — and the old adapter
 * is recognised by its own sentence. Matching on an error string is brittle, and
 * it is used here rather than in reverse (assuming any 400 means "stale") so the
 * brittleness fails SAFE: an unrecognised 400 surfaces as a real error instead of
 * silently hiding the rename control.
 */
const LEGACY_MEETINGS_400 = "expected /meetings/";

/**
 * Mirror of the adapter's TITLE_MAX_CHARS (choda-deck meeting-title.ts). Used to
 * cap the input so the person sees the limit while typing rather than losing the
 * save to a 400 after it.
 */
export const MEETING_TITLE_MAX_CHARS = 120;

export async function renameMeeting(id: string, title: string | null): Promise<string | null> {
  const res = await fetch(`${API_BASE}/meetings/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
  const body = (await res.json().catch(() => ({}))) as { title?: string | null; error?: string };
  if (res.status === 400 && (body.error ?? "").startsWith(LEGACY_MEETINGS_400)) {
    throw new MeetingsRouteMissingError();
  }
  // 405 is the same story told by an adapter that grew some other one-segment
  // route later: the path is known, this verb is not.
  if (res.status === 405) throw new MeetingsRouteMissingError();
  if (!res.ok) throw new Error(body.error ?? `rename failed: ${res.status}`);
  return body.title ?? null;
}

/**
 * TASK-2044 — delete a meeting entirely: audio, transcript, note and all.
 *
 * Distinct from `deleteMeetingAudio`, which keeps the meeting and drops only its
 * expensive half. This one is irreversible and leaves nothing behind, so the
 * caller is expected to have confirmed with the user first; this function does
 * not ask.
 *
 * Route-missing is detected the same way `renameMeeting` does it and for the
 * same reason — see the comment there.
 */
export async function deleteMeeting(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/meetings/${encodeURIComponent(id)}`, { method: "DELETE" });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 400 && (body.error ?? "").startsWith(LEGACY_MEETINGS_400)) {
    throw new MeetingsRouteMissingError();
  }
  if (res.status === 405) throw new MeetingsRouteMissingError();
  if (!res.ok) throw new Error(body.error ?? `deleting meeting failed: ${res.status}`);
}

// Task status as the adapter reports it (src/core/domain/task-types.ts).
// Declared here rather than beside TaskDetail because more than one
// response shape carries it.
export type TaskStatus = "TODO" | "READY" | "IN-PROGRESS" | "IMPLEMENTED" | "DONE" | "CANCELLED";

// TASK-1465 — mirror of the adapter's GET /workspaces (src/adapters/companion,
// fans out over listProjects()/findWorkspaces()). Lets a workspace be picked
// from a real dropdown instead of a manual workspaceId text-entry box.
export interface Workspace {
  id: string;
  projectId: string;
  label: string;
  cwd: string;
  archivedAt: string | null;
}

export function fetchWorkspaces(signal?: AbortSignal): Promise<{ workspaces: Workspace[] }> {
  return getJson<{ workspaces: Workspace[] }>("/workspaces", signal);
}

// TASK-1765 — GET /projects, the top of the browse hierarchy. The adapter
// returns FLAT projects with no nested workspaces[], so a project's workspaces
// come from grouping fetchWorkspaces() by projectId client-side. That is not a
// workaround: /workspaces already carries projectId, so no second round-trip
// per project is needed.
export interface Project {
  id: string;
  name: string;
  cwd: string;
  // TASK-2200 — the organisation the project belongs to. Optional because an
  // adapter older than the org column omits the field entirely.
  org?: string | null;
}

export function fetchProjects(signal?: AbortSignal): Promise<{ projects: Project[] }> {
  return getJson<{ projects: Project[] }>("/projects", signal);
}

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

/**
 * TASK-1799 — the adapter is older than this route.
 *
 * The companion talks to a VENDORED adapter bundle that refreshes only at
 * release (INBOX-1888), so a released app WILL meet an adapter that has never
 * heard of a route added after it was vendored. TASK-3201: the adapter's
 * `/healthz` lists the route ids it serves, and `requireRoute` raises this
 * error from that list, before the call — `route` is the id, e.g. `runs.agents`.
 *
 * Carried as its own error type for the same reason as BinaryFileError:
 * "your app is behind" and "that symbol has no declaration" are different
 * facts, and telling the reader the second when the first is true blames the
 * code for the client's age.
 */
export class AdapterRouteMissingError extends Error {
  constructor(readonly route: string) {
    super(`this adapter has no ${route} route`);
    this.name = "AdapterRouteMissingError";
  }
}

/** The other 404: the route exists, the workspace does not. */
export class UnknownWorkspaceError extends Error {
  constructor(readonly workspaceId: string) {
    super(`no workspace ${workspaceId}`);
    this.name = "UnknownWorkspaceError";
  }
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

export function fetchTask(id: string, signal?: AbortSignal): Promise<TaskDetail> {
  return getJson<TaskDetail>(`/tasks/${encodeURIComponent(id)}`, signal);
}

// TASK-1570 — conversations. Mirror of the adapter's GET /conversations (list,
// TASK-1158) and GET /conversations/:id (detail, TASK-1568). Field names follow
// the domain types verbatim — `authorName`, not `author` — because the adapter
// passes domain objects straight through.
export interface ConversationSummary {
  id: string;
  projectId: string;
  title: string;
  status: string;
  createdBy: string;
  decisionSummary: string | null;
  signedOff: string[];
  createdAt: string;
  decidedAt: string | null;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  authorName: string;
  content: string;
  kind: "message" | "decision" | "signoff";
  readBy: string[];
  createdAt: string;
}

export interface ConversationParticipant {
  conversationId: string;
  name: string;
}

export interface ConversationDetail {
  conversation: ConversationSummary;
  messages: ConversationMessage[];
  participants: ConversationParticipant[];
}

export function fetchConversation(id: string, signal?: AbortSignal): Promise<ConversationDetail> {
  return getJson<ConversationDetail>(`/conversations/${encodeURIComponent(id)}`, signal);
}

/** No model is configured. The normal state of most machines, not a failure. */
export class ReviewUnavailableError extends Error {
  constructor() {
    super("no model configured");
    this.name = "ReviewUnavailableError";
  }
}

/** The provider was reached and did not answer usefully. `kind` says how. */
export class ReviewFailedError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
    this.name = "ReviewFailedError";
  }
}

/** A deployment the configured resource actually has and that can answer a chat. */
export interface ReviewModel {
  id: string;
  model: string;
}

export interface ReviewModelList {
  models: ReviewModel[];
  /** The deployment the adapter falls back to when nothing is picked. */
  selected: string;
}

/**
 * TASK-1856 — what the picker offers. A GET, and it reaches no provider: the
 * adapter reads the resource's own deployment list. Calling it costs nothing,
 * which is why it is safe to call on open while a review is not.
 */
export async function fetchReviewModels(signal?: AbortSignal): Promise<ReviewModelList> {
  const res = await fetch(`${API_BASE}/claude-config/models`, { signal });
  if (res.status === 501) throw new ReviewUnavailableError();
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { kind?: string; error?: string };
    throw new ReviewFailedError(body.kind ?? "api", body.error ?? `model listing failed`);
  }
  const body = (await res.json()) as Partial<ReviewModelList>;
  return { models: body.models ?? [], selected: body.selected ?? "" };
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

// ---------------------------------------------------------------------------
// TASK-1966 — meeting recordings (adapter routes from choda-deck TASK-1965).
// ---------------------------------------------------------------------------

/** The two streams a meeting records. Stored as separate files, never mixed. */
export type MeetingTrack = "mic" | "loopback";

/** Mirror of the adapter's meta.json (choda-deck src/adapters/companion/meetings.ts). */
export interface MeetingMeta {
  id: string;
  startedAt: string;
  endedAt: string;
  tracks: MeetingTrack[];
  bytes: number;
  /**
   * TASK-2043 — a human-readable subject line, generated from the transcript and
   * editable by hand. Absent on every meeting recorded before the field existed
   * and null whenever generation was skipped or declined; both read the same to
   * the UI, which falls back to the start timestamp.
   */
  title?: string | null;
  /** TASK-1993 — when transcript.json was last written; null/absent until transcribed. */
  transcribedAt?: string | null;
  /**
   * TASK-2003 — when the audio was deliberately deleted to reclaim disk. The
   * meeting survives it: `tracks` still says what was recorded, and the
   * transcript is still readable. Absent on an adapter that predates the route,
   * which reads the same as "audio still there" — the safe default, since that
   * adapter cannot have deleted any.
   */
  audioDeletedAt?: string | null;
}

/** Mirror of choda-deck TASK-1991's transcript.json segment. */
export interface TranscriptSegment {
  track: MeetingTrack;
  speaker: "Me" | "Them";
  startMs: number;
  endMs: number;
  text: string;
  locale: string | null;
}

export interface MeetingTranscript {
  meetingId: string;
  createdAt: string;
  segments: TranscriptSegment[];
}

/**
 * Why a transcription did not happen. Three different facts, kept apart because
 * each tells the reader to do something different — and none of them means
 * "there is no transcript yet":
 *
 *   * `unconfigured`  (501) — the adapter has no Azure Speech key. Nothing is
 *                     broken; one capability is off.
 *   * `route-missing` (404) — this adapter predates the route (a vendored copy).
 *   * `failed`        (anything else, typically 502) — Azure or the adapter
 *                     failed this time; the recording is untouched and a retry
 *                     is reasonable.
 */
export class TranscribeError extends Error {
  constructor(
    readonly kind: "unconfigured" | "route-missing" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "TranscribeError";
  }
}

export async function transcribeMeeting(id: string): Promise<MeetingTranscript> {
  const res = await fetch(`${API_BASE}/meetings/${encodeURIComponent(id)}/transcribe`, { method: "POST" });
  if (res.status === 501) throw new TranscribeError("unconfigured", "speech not configured");
  if (res.status === 404) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    // The route answering "meeting not found" is a different fact from the route
    // not existing at all, and only the second means a stale adapter.
    if (body?.error === "meeting not found") throw new TranscribeError("failed", "meeting not found");
    throw new TranscribeError("route-missing", "transcribe route not present on this adapter");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string; detail?: string } | null;
    throw new TranscribeError("failed", body?.detail ?? body?.error ?? `transcribe failed: ${res.status}`);
  }
  return (await res.json()) as MeetingTranscript;
}

/** A transcript already on disk, read back through the artifacts byte route. */
export async function fetchTranscript(id: string, signal?: AbortSignal): Promise<MeetingTranscript> {
  const res = await fetch(`${API_BASE}/artifacts/meetings/${encodeURIComponent(id)}/transcript.json`, { signal });
  if (!res.ok) throw new Error(`transcript read failed: ${res.status}`);
  return (await res.json()) as MeetingTranscript;
}

/**
 * `GET /meetings` answered 404 — the route does not exist on this adapter.
 *
 * Not an error in the ordinary sense: the shipped app carries a VENDORED copy of
 * the adapter, and a route added after that copy was taken 404s until
 * `pnpm run vendor:adapter` runs and a release goes out. The view renders this as
 * a capability note naming the stale adapter, because "you have no recordings"
 * and "this build cannot store recordings" must never look the same.
 */
export class MeetingsRouteMissingError extends Error {
  constructor() {
    super("meetings route not present on this adapter");
    this.name = "MeetingsRouteMissingError";
  }
}

export async function fetchMeetings(signal?: AbortSignal): Promise<MeetingMeta[]> {
  const res = await fetch(`${API_BASE}/meetings`, { signal });
  if (res.status === 404) throw new MeetingsRouteMissingError();
  if (!res.ok) throw new Error(`meetings listing failed: ${res.status}`);
  return (await res.json()) as MeetingMeta[];
}

/**
 * One timeslice of one track. The adapter refuses anything but `last + 1` with
 * 409, so callers MUST send a track's chunks strictly in order — see the upload
 * queue in RecorderProvider, which serialises them per track.
 */
export async function postMeetingChunk(
  id: string,
  track: MeetingTrack,
  seq: number,
  chunk: Blob,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/meetings/${encodeURIComponent(id)}/chunk?track=${track}&seq=${seq}`,
    { method: "POST", headers: { "content-type": "audio/webm" }, body: chunk },
  );
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(detail?.error ?? `chunk ${track}#${seq} failed: ${res.status}`);
  }
}

export async function finalizeMeeting(
  id: string,
  times: { startedAt: string; endedAt: string },
): Promise<MeetingMeta> {
  const res = await fetch(`${API_BASE}/meetings/${encodeURIComponent(id)}/finalize`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(times),
  });
  if (!res.ok) throw new Error(`finalize failed: ${res.status}`);
  return (await res.json()) as MeetingMeta;
}

/** Playback goes through the existing artifacts byte route, which serves audio/webm. */
export function meetingAudioUrl(id: string, track: MeetingTrack): string {
  return `${API_BASE}/artifacts/meetings/${encodeURIComponent(id)}/${track}.webm`;
}

// ---------------------------------------------------------------------------
// TASK-1994 — save a meeting's transcript and note; draft the note (choda-deck
// TASK-1992 / TASK-1994 adapter routes).
// ---------------------------------------------------------------------------

export type MeetingFileName = "transcript.md" | "note.md";

export interface SaveMeetingFilesRequest {
  projectId: string | null;
  workspaceId: string | null;
  date: string;
  slug: string;
  files: Array<{ name: MeetingFileName; markdown: string }>;
  alsoRepo: boolean;
  keepOutOfGit: boolean;
  /** TASK-2736 — the reviewed structured note; the adapter keeps it beside the meeting. */
  note?: object;
}

export async function saveMeetingFiles(id: string, body: SaveMeetingFilesRequest): Promise<{ written: string[] }> {
  const res = await fetch(`${API_BASE}/meetings/${encodeURIComponent(id)}/files`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as { written?: string[]; error?: string; path?: string } | null;
  if (res.status === 409) throw new Error(`Already saved: ${json?.path ?? "a file with this name exists"}`);
  if (!res.ok) throw new Error(json?.error ?? `save failed: ${res.status}`);
  return { written: json?.written ?? [] };
}

export interface NotePart {
  fromMs: number;
  toMs: number;
  kind: "client" | "internal";
}

export interface GlossaryEntry {
  heard: string[];
  term: string;
}

export interface DraftNoteRequest {
  client: string;
  project: string | null;
  topic?: string;
  attendees?: string[];
  language: "vi" | "en";
  parts?: NotePart[];
  includeInternal: boolean;
  glossary?: GlossaryEntry[];
  /** TASK-2004 — which deployment drafts it. Absent means the configured one. */
  model?: string;
}

export interface DroppedNoteItem {
  section: string;
  text: string;
  atMs: number | null;
  reason: "no-timestamp" | "outside-segments" | "internal-part";
}

/**
 * One row of the note's "Việc cần làm" table. The draft route keeps these
 * structured beside the rendered markdown (TASK-1992), so TASK-1995's inbox
 * send reads `atMs` from the row rather than parsing `▶ mm:ss` back out of the
 * markdown — a parse that would break the moment the heading is translated.
 */
export interface NoteAction {
  text: string;
  atMs: number;
  owner: string;
  due: string | null;
}

export interface DraftNoteResponse {
  markdown: string;
  dropped: DroppedNoteItem[];
  note?: { actions?: NoteAction[] };
  /** The deployment that actually answered — the picked one, or the fallback. */
  usedModel?: string;
}

export async function draftMeetingNote(id: string, body: DraftNoteRequest): Promise<DraftNoteResponse> {
  const res = await fetch(`${API_BASE}/meetings/${encodeURIComponent(id)}/note/draft`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as (DraftNoteResponse & { error?: string; kind?: string }) | null;
  if (res.status === 501) throw new Error("No AI model is configured on this adapter, so it cannot draft a note.");
  if (!res.ok || !json) throw new Error(json?.error ? `${json.error}${json.kind ? ` (${json.kind})` : ""}` : `draft failed: ${res.status}`);
  return {
    markdown: json.markdown,
    dropped: json.dropped ?? [],
    note: json.note ?? {},
    ...(json.usedModel ? { usedModel: json.usedModel } : {}),
  };
}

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

// TASK-2359 — the improve loop (TASK-2352), served by the adapter's /improve/:ws
// routes (choda-deck TASK-2357). Mirrors of src/core/domain/improve/* there:
// the config (improve-config.ts) and the scorecard `choda-deck improve measure`
// writes (measure-engine.ts).
export type ImproveMode = "off" | "manual" | "scheduled";
export type CriterionBy = "auto" | "agent" | "you";

export interface ImproveCriterion {
  name: string;
  by: CriterionBy;
  measure: string;
  target: string | number;
  /** Ticked "good enough" — the loop stops proposing for it. */
  good?: boolean;
}

export interface ImproveConfig {
  mode: ImproveMode;
  url: string;
  startCmd?: string;
  testCmd?: string;
  pages: string[];
  flows: { name: string; steps: string; spec?: string }[];
  criteria: ImproveCriterion[];
  model: string;
  maxProposals: number;
  stopAfterFlat: number;
}

export interface ImproveConfigIssue {
  field: string;
  message: string;
}

export interface ImproveCriterionScore {
  name: string;
  by: CriterionBy;
  measure: string;
  target: string | number;
  /** null until measured — an `agent` criterion before the evaluator ran, or `you`. */
  value: number | boolean | null;
  /** The evaluator's evidence for an `agent` score, or why a value is missing. */
  note?: string;
}

export interface ImproveScorecard {
  ws: string;
  date: string;
  generatedAt: string;
  commit: string | null;
  tests: { total: number; passed: number; failed: number; passRate: number | null } | null;
  pages: {
    path: string;
    /** Relative to the workspace's improve dir: `<date>/<slug>.png`. */
    screenshot: string;
    lcpMs: number | null;
    consoleErrors: number;
    uiChanged: boolean;
    diffRatio: number | null;
  }[];
  flows: { name: string; pass: boolean; durationMs: number | null; steps: number | null }[];
  criteria: ImproveCriterionScore[];
}

export interface ImproveRun {
  runId: string;
  ws: string;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
}

export interface ImproveProposal {
  id: string;
  content: string;
  status: string;
  createdAt: string;
}

export interface RejectedIdea {
  inboxId: string;
  reason: string;
  at: string;
  content: string;
}

export interface ImproveOverview {
  /** null: the workspace has no `.choda/improve.json` (or it failed to parse — see configError). */
  config: ImproveConfig | null;
  configError: ImproveConfigIssue[] | null;
  /** Up to 14 days, oldest first. */
  scorecards: ImproveScorecard[];
  /** Newest first. */
  runs: ImproveRun[];
  rejected: RejectedIdea[];
  proposals: ImproveProposal[];
}

/** A 400 from PUT config names the offending field, so the form can put the message next to it. */
export class ImproveConfigSaveError extends Error {
  constructor(
    message: string,
    readonly field: string,
    readonly errors: ImproveConfigIssue[],
  ) {
    super(message);
    this.name = "ImproveConfigSaveError";
  }
}

const improvePath = (ws: string): string => `/improve/${encodeURIComponent(ws)}`;

export function fetchImprove(ws: string, signal?: AbortSignal): Promise<ImproveOverview> {
  return getJson<ImproveOverview>(improvePath(ws), signal);
}

export async function saveImproveConfig(ws: string, config: ImproveConfig): Promise<ImproveConfig> {
  const res = await fetch(`${API_BASE}${improvePath(ws)}/config`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(config),
  });
  const json = (await res.json().catch(() => null)) as
    | { config?: ImproveConfig; error?: string; field?: string; errors?: ImproveConfigIssue[] }
    | null;
  if (res.status === 400) {
    throw new ImproveConfigSaveError(json?.error ?? "invalid config", json?.field ?? "", json?.errors ?? []);
  }
  if (!res.ok || !json?.config) throw new Error(json?.error ?? `HTTP ${res.status} saving improve config`);
  return json.config;
}

export function startImproveRun(ws: string): Promise<{ runId: string }> {
  return postJson<{ runId: string }>(`${improvePath(ws)}/run`);
}

export function fetchImproveRun(ws: string, runId: string, signal?: AbortSignal): Promise<ImproveRun & { log: string }> {
  return getJson<ImproveRun & { log: string }>(`${improvePath(ws)}/runs/${encodeURIComponent(runId)}`, signal);
}

export function approveImproveProposal(ws: string, inboxId: string): Promise<{ inboxId: string; taskId: string }> {
  return postJson(`${improvePath(ws)}/proposals/${encodeURIComponent(inboxId)}/approve`);
}

export function rejectImproveProposal(ws: string, inboxId: string, reason: string): Promise<{ inboxId: string }> {
  return postJson(`${improvePath(ws)}/proposals/${encodeURIComponent(inboxId)}/reject`, { reason });
}

/** Same-origin, so the packaged app's proxy adds the bridge token an <img> cannot send. */
export function improveScreenshotUrl(ws: string, screenshot: string): string {
  return `${API_BASE}${improvePath(ws)}/screenshots/${screenshot.split("/").map(encodeURIComponent).join("/")}`;
}

// TASK-2381 — what automated sources filed and nobody has decided on yet,
// served by choda-deck's GET /inbox/pending (TASK-2380): only items tagged
// [activity-digest], [improve:<ws>] or [improve-note:<ws>], digest first.
// TASK-2419: plus [loop:<ws>] — status notices from /choda-autopilot and
// /choda-burn-backlog, which the adapter refuses to convert (TASK-2417).
export type PendingSource = "activity-digest" | "improve" | "improve-note" | "loop";

export interface PendingItem {
  id: string;
  source: PendingSource;
  workspaceId: string | null;
  /** First line of the item, its tag removed. */
  title: string;
  content: string;
  createdAt: string;
}

export async function fetchPending(signal?: AbortSignal): Promise<PendingItem[]> {
  return (await getJson<{ items: PendingItem[] }>("/inbox/pending", signal)).items;
}

export function convertPending(id: string): Promise<{ inboxId: string; taskId: string }> {
  return postJson(`/inbox/${encodeURIComponent(id)}/convert`);
}

export function archivePending(id: string, reason: string): Promise<{ inboxId: string }> {
  return postJson(`/inbox/${encodeURIComponent(id)}/archive`, { reason });
}

// TASK-2384 — Claude Code sessions waiting on Butter, from choda-deck's
// GET /attention (written by the attention hook, TASK-2383).
export interface AttentionSession {
  sessionId: string;
  cwd: string;
  workspaceId: string | null;
  /** finished = a turn ended and nobody has typed since; waiting = needs a permission or an answer. */
  state: "finished" | "waiting";
  since: string;
}

export async function fetchAttention(signal?: AbortSignal): Promise<AttentionSession[]> {
  return (await getJson<{ sessions: AttentionSession[] }>("/attention", signal)).sessions;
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

// TASK-2550 — the two writes that settle a conversation: record its decision
// (POST /conversations/:id/decide, TASK-2541) and sign off as one participant
// (POST /conversations/:id/signoff, TASK-2549). A thread folds to `decided`
// only once it has a decision and every participant has signed off.
export function decideConversation(id: string, decision: string): Promise<{ conversation: ConversationSummary }> {
  return postJson(`/conversations/${encodeURIComponent(id)}/decide`, { decision });
}

export function signoffConversation(
  id: string,
  name: string,
): Promise<{ conversation: ConversationSummary; signedOff: string[]; decided: boolean }> {
  return postJson(`/conversations/${encodeURIComponent(id)}/signoff`, { name });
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
