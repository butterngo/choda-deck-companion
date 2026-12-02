import { postJson } from "../../shared/api/fetch";
import { COMPANION_CAPTURE_SOURCE, type CaptureResult } from "../../shared/api/capture";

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
