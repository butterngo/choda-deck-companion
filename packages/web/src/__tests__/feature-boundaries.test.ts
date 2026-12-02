// TASK-3597 — the import rule of system-design §5: a feature imports `shared/`
// and its own folder, never another feature. Anything two features need moves to
// shared/, so the rule is what keeps a screen deletable on its own.
//
// Two halves, the same shape as route-reachability.test.ts: fixtures prove the
// matcher catches each import form (a detector that misses one passes quietly),
// and a live scan runs it over the real features/ tree.

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

// vitest runs with cwd = packages/web (see single-api.test.ts).
const SRC = join(process.cwd(), "src");

/** Every relative module specifier in a source file: static, re-export, dynamic, vi.mock. */
export function relativeSpecifiers(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/(?:\bfrom|\bimport|vi\.mock)\s*\(?\s*["'](\.{1,2}\/[^"']*)["']/g)) {
    if (m[1] !== undefined) out.push(m[1]);
  }
  return out;
}

/**
 * The violations in one file, given its path relative to src/ (posix). A file
 * under features/<a>/ may not reach features/<b>/. Outside a test it may reach
 * only shared/ and its own folder — not router.tsx or layouts/, which import every
 * feature. A test may mount the router to prove its route; that is still no
 * import of another feature.
 */
export function boundaryViolations(file: string, source: string): string[] {
  const own = /^features\/([^/]+)\//.exec(file)?.[1];
  if (own === undefined) return [];
  const isTest = /(^|\/)__tests__\//.test(file);
  const out: string[] = [];
  for (const spec of relativeSpecifiers(source)) {
    const target = posix.normalize(posix.join(posix.dirname(file), spec));
    const other = /^features\/([^/]+)/.exec(target)?.[1];
    if (other !== undefined && other !== own) out.push(`${file} -> ${spec}`);
    else if (!isTest && other === undefined && !target.startsWith("shared/")) {
      out.push(`${file} -> ${spec}`);
    }
  }
  return out;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(ent.name)) out.push(p);
  }
  return out;
}

describe("feature boundaries — the matcher", () => {
  it("catches a static import of another feature", () => {
    const src = 'import { RunFlow } from "../runs/components/RunFlow";\n';
    expect(boundaryViolations("features/today/TodayView.tsx", src)).toEqual([
      "features/today/TodayView.tsx -> ../runs/components/RunFlow",
    ]);
  });

  it("catches a type-only import, a re-export, a dynamic import and a vi.mock path", () => {
    const src = [
      'import type { RunItem } from "../../runs/api";',
      'export { fetchRuns } from "../../runs/api";',
      'const m = await import("../../meetings/MeetingsView");',
      'vi.mock("../../improve/hooks/use-improve", () => ({}));',
    ].join("\n");
    expect(boundaryViolations("features/decide/__tests__/x.test.tsx", src)).toHaveLength(4);
  });

  it("allows shared/, its own folder and packages", () => {
    const src = [
      'import { useQuery } from "@tanstack/react-query";',
      'import { getJson } from "../../../shared/api/fetch";',
      'import { fetchRuns } from "../api";',
      'import { FileDiff } from "./FileDiff";',
    ].join("\n");
    expect(boundaryViolations("features/runs/components/RunFlow.tsx", src)).toEqual([]);
  });

  it("refuses the router or a layout from feature source, but not from its test", () => {
    const src = 'import { routes } from "../../router";\n';
    expect(boundaryViolations("features/today/hooks/x.ts", src)).toHaveLength(1);
    expect(boundaryViolations("features/today/__tests__/x.test.tsx", 'import { routes } from "../../../router";\n')).toEqual([]);
  });
});

describe("feature boundaries — the real tree", () => {
  it("no feature imports another feature", () => {
    const files = walk(join(SRC, "features"));
    expect(files.length).toBeGreaterThan(0);
    const violations = files.flatMap((abs) => {
      const rel = abs.slice(SRC.length + 1).split(/[\\/]/).join("/");
      return boundaryViolations(rel, readFileSync(abs, "utf8"));
    });
    expect(violations).toEqual([]);
  });
});
