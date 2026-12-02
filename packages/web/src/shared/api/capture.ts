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
