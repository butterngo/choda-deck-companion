// TASK-3593 — the `panel` query param that opens DetailPanel over any screen.
//
// `?panel=task:TASK-1` or `?panel=conversation:CONV-1`, in the hash. It replaces
// the `/tasks/:id` and `/conversations` routes (system-design §5): opening a
// task from a Runs card must not unmount the Runs list, so the task is a param
// on the CURRENT path rather than a path of its own.
//
// The colon is written literally. URLSearchParams would encode it as %3A, which
// is correct but makes the hash unreadable in the one place a human reads it.

export type PanelKind = "task" | "conversation";

export interface PanelTarget {
  kind: PanelKind;
  id: string;
}

export const PANEL_PARAM = "panel";

/** Reads a `panel` value; anything that is not `<kind>:<id>` is null. */
export function parsePanel(value: string | null): PanelTarget | null {
  if (!value) return null;
  const at = value.indexOf(":");
  if (at <= 0) return null;
  const kind = value.slice(0, at);
  const id = value.slice(at + 1);
  if ((kind !== "task" && kind !== "conversation") || id === "") return null;
  return { kind, id };
}

/**
 * The search string for `search` with the panel set to `target`, or removed
 * when `target` is null. Every other param is kept: a screen's own state (the
 * Improve workspace, a filter) survives opening and closing the panel.
 */
export function panelSearch(search: string, target: PanelTarget | null): string {
  const params = new URLSearchParams(search);
  params.delete(PANEL_PARAM);
  const rest = params.toString();
  const panel = target ? `${PANEL_PARAM}=${target.kind}:${encodeURIComponent(target.id)}` : "";
  const joined = [rest, panel].filter((s) => s !== "").join("&");
  return joined === "" ? "" : `?${joined}`;
}
