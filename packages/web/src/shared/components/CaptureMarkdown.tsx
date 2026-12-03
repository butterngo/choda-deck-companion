// TASK-1569 — the one markdown renderer that knows about capture artifacts.
//
// A capture body embeds `![capture](captures/ab12.png)`. Rendered by plain
// react-markdown that becomes an <img> pointing at a path the browser cannot
// resolve; rendered by a <pre> (as task bodies were) it stays literal text. This
// component rewrites those refs to `/api/artifacts/...` and picks the right
// element: images inline, everything else (.har, .json, .jsonl, .md) a download
// link, because a HAR file in an <img> is just a broken icon.
//
// TASK-1781 adds two things, and only one of them is unconditional.
//
//   remark-gfm is ALWAYS on. Without it a pipe table renders as a paragraph of
//   pipes, and ADR-031 and ADR-032 carry their actual decisions in tables — the
//   tier table, the pillar map, the §6 verdicts. That is not cosmetic for a
//   reader trying to audit a decision.
//
//   `diagrams` is OPT-IN and defaults off. mermaid unpacks to 84 MB against a
//   196 MB installer, so only the docs pane and the task page (TASK-2598: a
//   plan's `## Sequence` diagram) ask for it; knowledge detail and conversation
//   threads keep rendering a mermaid fence as a code block. Even when enabled
//   the module is only imported once a fence actually appears — see MermaidBlock.

import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { MermaidBlock } from "./MermaidBlock";
import { fenceAtLine, type MermaidFence } from "../lib/mermaid-fences";
import {
  isImageRef,
  normalizeCaptureBody,
  resolveCaptureRef,
  toArtifactsRelative,
} from "../lib/capture-refs";
import { panelFromHref, remarkPanelIds } from "../lib/panel-ids";
import { PanelLink } from "./PanelLink";

function fileNameOf(ref: string): string {
  const rel = toArtifactsRelative(ref) ?? ref;
  return rel.split("/").pop() || rel;
}

export function CaptureMarkdown({
  children,
  diagrams = false,
  editFence,
  panelIds = false,
}: {
  children: string;
  /**
   * TASK-3593 — make bare TASK-/CONV- ids open DetailPanel. Opt-in: it needs a
   * router, and a task body linking its own id back to itself is noise.
   */
  panelIds?: boolean;
  /** Render ```mermaid fences as diagrams. On in the docs pane and the task page only. */
  diagrams?: boolean;
  /**
   * Put an Edit button on each diagram that can be identified.
   *
   * The docs pane passes the fence list it already computed rather than letting
   * this component re-derive one: two lists built by two callers is how the
   * index a click sends stops meaning the diagram under the click.
   */
  editFence?: { fences: MermaidFence[]; onEdit: (index: number) => void };
}): React.JSX.Element {
  return (
    <div className="prose prose-sm dark:prose-invert max-w-none">
      <Markdown
        remarkPlugins={panelIds ? [remarkGfm, remarkPanelIds] : [remarkGfm]}
        components={{
          code: ({ node, className, children: codeChildren, ...rest }) => {
            const isMermaid = (className ?? "").split(" ").includes("language-mermaid");
            if (diagrams && isMermaid) {
              const code = String(codeChildren).trimEnd();
              const line = node?.position?.start.line;
              // No editFence, no position, or a fence this cannot identify with
              // confidence — draw the picture with no button on it. Silently
              // dropping the control is the safe failure; a button carrying a
              // guessed index would write to the wrong diagram.
              const fence =
                editFence !== undefined && typeof line === "number"
                  ? fenceAtLine(editFence.fences, line, code)
                  : null;
              return (
                <MermaidBlock
                  code={code}
                  edit={
                    fence === null || editFence === undefined
                      ? undefined
                      : {
                          label: `Diagram ${fence.index + 1}`,
                          onEdit: () => editFence.onEdit(fence.index),
                        }
                  }
                />
              );
            }
            return (
              <code className={className} {...rest}>
                {codeChildren}
              </code>
            );
          },
          img: ({ src, alt }) => {
            const ref = typeof src === "string" ? src : "";
            const resolved = resolveCaptureRef(ref);
            // A non-image artifact written as an image ref (a HAR bundle linked
            // with `![]()`) would render as a broken icon — send it to the link
            // branch instead.
            if (!isImageRef(ref) && resolved !== ref) {
              return (
                <a href={resolved} download={fileNameOf(ref)}>
                  {alt || fileNameOf(ref)}
                </a>
              );
            }
            return (
              <img
                src={resolved}
                alt={alt || "capture"}
                loading="lazy"
                className="max-w-full rounded border border-zinc-200 dark:border-zinc-800"
              />
            );
          },
          a: ({ href, children: linkChildren }) => {
            const ref = typeof href === "string" ? href : "";
            const panel = panelIds ? panelFromHref(ref) : null;
            if (panel) return <PanelLink target={panel}>{linkChildren}</PanelLink>;
            const resolved = resolveCaptureRef(ref);
            if (resolved === ref) {
              return (
                <a href={ref} target="_blank" rel="noreferrer">
                  {linkChildren}
                </a>
              );
            }
            return (
              <a href={resolved} download={fileNameOf(ref)}>
                {linkChildren}
              </a>
            );
          },
        }}
      >
        {/* Pre-parse normalization — a legacy backslash path in a link
            destination is eaten by CommonMark escaping before any component
            override could see it. */}
        {normalizeCaptureBody(children)}
      </Markdown>
    </div>
  );
}
