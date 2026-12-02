// TASK-1574 AC-5 — guard the bounded-scroll containers against silent removal.
//
// Honest scope: jsdom has no layout engine, so this proves the CLASSES are
// present, not that they work. The behaviour itself (detail in view, image
// naturalWidth > 0, page height bounded) is only provable in a real browser.
// This test exists so a later refactor cannot drop the fix without turning
// something red.
//
// TASK-1623 — rewritten, because it was pinning a mechanism that was measurably
// WRONG. The panes used to bound themselves with
// `max-h-[calc(100vh - <n>rem)]`, five different guesses across eight call
// sites at the same question: "how much chrome is above me?" None was right.
// Measured in a real browser at 1080px tall, the Knowledge panes stopped 183px
// short of the window — the app looked like it refused to use the screen.
//
// The shell now hands each view its exact height and a pane says `flex-1
// min-h-0 overflow-y-auto`. So the assertions moved from the arithmetic to the
// intent: a pane scrolls internally, and it can actually shrink.
//
// The `calc(100vh` assertion is NEW — the old test had nothing stopping a
// return to the guessed-offset approach. That is the regression worth pinning,
// since it is the one that already happened.

// TASK-3593 — the four two-pane screens this file pinned (Conversations,
// Knowledge, Vault, Workspace docs) were cut. The viewport guard stays, widened
// to every view and component, so the guessed-offset approach cannot return.
//
// TASK-3597 — views and components now live under features/<name>/ and shared/,
// so the scan walks those two trees instead of the old flat views/ and components/.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { join } from "path";

const SRC = join(__dirname, "..");

function tsxIn(dir: string): string[] {
  return readdirSync(join(SRC, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx") && !/__tests__/.test(f))
    .map((f) => join(dir, f));
}

describe("bounded panes (TASK-1574)", () => {
  it("no view or component guesses its height from the viewport", () => {
    // `calc(100vh - <n>rem)` cannot be right: the offset depends on the view,
    // the window size and whether a filter row is showing, and it double-counts
    // the padding of the element it is nested inside.
    const files = [...tsxIn("features"), ...tsxIn("shared")];
    expect(files.length).toBeGreaterThan(0);
    const offenders = files.filter((f) => /calc\(100vh/.test(readFileSync(join(SRC, f), "utf8")));
    expect(offenders, "these files bound themselves against the viewport").toEqual([]);
  });
});
