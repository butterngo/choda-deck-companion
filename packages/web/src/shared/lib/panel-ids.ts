// TASK-3593 — turn bare `TASK-123` / `CONV-1791781233600-1` ids in markdown into
// links that open DetailPanel. Loop notices and digest items name the task or
// thread they are about in plain text (439 of 470 pending items name a task);
// without this the reader copies the id and has nowhere to paste it.
//
// A remark plugin over text nodes, not a regex over the raw string: an id inside
// a code span, a fence or an existing link must stay as it is, and only the
// syntax tree knows which text is which.
//
// The link url is the panel's own search string (`?panel=task:TASK-1`), which
// react-markdown's url sanitizer keeps; CaptureMarkdown's `a` renderer turns it
// into a PanelLink so the current screen stays mounted.

import { PANEL_PARAM, parsePanel, type PanelTarget } from "./panel";

const ID = /\b(TASK|CONV)-\d+(?:-\d+)?\b/g;

const PREFIX = `?${PANEL_PARAM}=`;

interface Node {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
}

/** Nodes whose text is never rewritten: code is literal, a link already links. */
const SKIP = new Set(["code", "inlineCode", "link", "linkReference", "html"]);

function split(value: string): Node[] | null {
  const out: Node[] = [];
  let last = 0;
  for (const m of value.matchAll(ID)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: "text", value: value.slice(last, at) });
    const kind = m[1] === "TASK" ? "task" : "conversation";
    out.push({
      type: "link",
      url: `${PREFIX}${kind}:${m[0]}`,
      children: [{ type: "text", value: m[0] }],
    });
    last = at + m[0].length;
  }
  if (out.length === 0) return null;
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

function walk(node: Node): void {
  if (!node.children || SKIP.has(node.type)) return;
  node.children = node.children.flatMap((child) => {
    if (child.type === "text" && child.value) return split(child.value) ?? [child];
    walk(child);
    return [child];
  });
}

export function remarkPanelIds(): (tree: Node) => void {
  return walk;
}

/** The panel a link written by `remarkPanelIds` opens, or null for any other href. */
export function panelFromHref(href: string): PanelTarget | null {
  return href.startsWith(PREFIX) ? parsePanel(href.slice(PREFIX.length)) : null;
}
