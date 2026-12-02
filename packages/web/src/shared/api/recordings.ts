// TASK-1966 — meeting recordings (adapter routes from choda-deck TASK-1965).
// The recorder lives in the shell (it keeps recording across screens), so the
// upload calls it makes and the shapes they carry are shared; the rest of the
// meetings API is features/meetings/api.ts.

import { API_BASE } from "./fetch";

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
