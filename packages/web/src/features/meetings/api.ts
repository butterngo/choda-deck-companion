import { API_BASE, getJson, postJson } from "../../shared/api/fetch";
import { COMPANION_CAPTURE_SOURCE, type CaptureResult } from "../../shared/api/capture";
import { ReviewFailedError, ReviewUnavailableError } from "../../shared/api/review";
import type { MeetingMeta, MeetingTrack } from "../../shared/api/recordings";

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
