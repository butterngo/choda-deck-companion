// TASK-3614 — a report or doc file opens with a YAML frontmatter block. Rendered
// as markdown, its `---` becomes a rule and `goal: "TASK-10"` above the closing
// `---` becomes a setext heading, so viewers drop the block before rendering.
// Copy keeps the file as it is.

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** The markdown without a leading `---` … `---` block; unchanged when there is none. */
export function stripFrontmatter(markdown: string): string {
  return markdown.replace(FRONTMATTER, "").replace(/^\s+/, "");
}
