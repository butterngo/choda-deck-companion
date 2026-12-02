// TASK-1595 — the sidebar shell + layout contract.
//
// SidebarNav is tested directly (it is presentational and takes counts as
// props); the Shell-level assertions cover the structural contract that a
// component test cannot see — where StatusBar lives, and which element owns
// scroll.

import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { SidebarNav } from "../../shared/components/nav/SidebarNav";
import { StatusBar } from "../../shared/components/StatusBar";
import type { HealthView } from "../../shared/hooks/use-health";

function nav(path: string, counts?: Parameters<typeof SidebarNav>[0]["counts"]) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<SidebarNav counts={counts} />} />
      </Routes>
    </MemoryRouter>
  );
}

describe("SidebarNav", () => {
  // TASK-3593 — the cut left two groups: the top group (Today, decide, Runs,
  // Meetings) and Settings. The Knowledge section and its roll-up count went
  // with the Knowledge and Vault screens.
  it("renders the top group and the Settings group", () => {
    nav("/today");
    expect(screen.getByText("Settings")).toBeInTheDocument();
    for (const label of ["Today", "Runs", "Meetings", "Secrets", "Improve"]) {
      expect(screen.getByRole("link", { name: new RegExp(label, "i") })).toBeInTheDocument();
    }
    // CONTROL: the cut screens have no entry.
    for (const label of ["Projects", "Conversations", "Graph", "Sync", "Vault", "Assistant"]) {
      expect(screen.queryByRole("link", { name: new RegExp(label, "i") })).toBeNull();
    }
    expect(screen.queryByRole("button", { name: /knowledge/i })).toBeNull();
  });

  // TASK-3598 AC-1 — the system-design §5 rail, in order: the five screens,
  // then the Settings group with Secrets and Improve at the bottom.
  it("renders Today, Decide, Runs, Capture, Meetings in order, then Settings with Secrets, Improve", () => {
    const { container } = nav("/today");
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "Today",
      "Decide",
      "Runs",
      "Capture",
      "Meetings",
      "Secrets",
      "Improve",
    ]);
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/today",
      "/decide",
      "/runs",
      "/capture",
      "/meetings",
      "/settings/secrets",
      "/settings/improve",
    ]);
    // The Settings label heads the group holding exactly Secrets and Improve,
    // and that group comes after Meetings.
    const label = screen.getByText("Settings");
    const group = label.parentElement as HTMLElement;
    expect(within(group).getAllByRole("link").map((l) => l.textContent)).toEqual(["Secrets", "Improve"]);
    const meetings = screen.getByRole("link", { name: "Meetings" });
    expect(meetings.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Pushed to the bottom of the rail's flex column.
    expect(group.className).toMatch(/\bmt-auto\b/);
    expect(container.querySelector("nav")?.className).toMatch(/\bflex-col\b/);
  });

  it("points Secrets and Improve at their settings paths", () => {
    nav("/today");
    expect(screen.getByRole("link", { name: /Secrets/ }).getAttribute("href")).toBe("/settings/secrets");
    expect(screen.getByRole("link", { name: /Improve/ }).getAttribute("href")).toBe("/settings/improve");
  });

  it("omits counts entirely when none are supplied", () => {
    const { container } = nav("/today");
    // A component that rendered `undefined` or `0` would show stray digits.
    expect(container.textContent).not.toMatch(/\d/);
  });
});

describe("Shell layout contract", () => {
  const health: HealthView = {
    health: { loopAlive: true, lastPullAgeSec: 12, jwtState: "refresh", reachable: true },
    conn: "connected",
    lastFetchedAgoSec: 3,
  };

  it("keeps StatusBar inside the sidebar, not as a sibling of main", () => {
    // AC-5 asserts containment rather than mere presence: a StatusBar rendered
    // above <main> would still be "present".
    render(
      <MemoryRouter>
        <div className="flex">
          <aside data-testid="sidebar">
            <StatusBar view={health} />
          </aside>
          <main data-testid="main" />
        </div>
      </MemoryRouter>
    );
    const sidebar = screen.getByTestId("sidebar");
    expect(within(sidebar).getByRole("status")).toBeInTheDocument();
    expect(within(screen.getByTestId("main")).queryByRole("status")).toBeNull();
  });

  it("renders StatusBar compactly enough for a 216px column", () => {
    // The move from a full-width strip to the sidebar foot is a layout change,
    // so assert the stack direction rather than trusting it.
    render(<StatusBar view={health} />);
    expect(screen.getByRole("status").className).toMatch(/flex-col/);
  });
});

// TASK-1595 AC-7 — the icon rail.
//
// This existed only in the mockup's CSS and was never ported to React: the
// sidebar stayed 216px with labels visible at every width, and 157 green tests
// plus four green gates said nothing. Measured in a real browser, not inferred.
//
// jsdom applies no CSS, so these assert the CLASSES that encode the breakpoint.
// That is weaker than a rendered measurement — the browser check in
// docs/reports/task-1595-ac-verification.md is the real proof — but it is
// enough to fail loudly if someone drops the responsive prefixes again.
describe("Shell icon rail (AC-7)", () => {
  it("SidebarNav labels are sr-only until the rail breakpoint", () => {
    const { container } = nav("/today");
    const labels = container.querySelectorAll("nav a span");
    expect(labels.length).toBeGreaterThan(0);
    for (const el of labels) {
      // sr-only keeps the accessible name while hiding it visually; `hidden`
      // would strip the name from the a11y tree and leave unlabelled icons.
      if (el.className.includes("tabular-nums")) continue; // counts
      expect(el.className).toMatch(/sr-only/);
      expect(el.className).toMatch(/rail:not-sr-only/);
    }
  });

  it("group labels are display-hidden below the breakpoint", () => {
    nav("/today");
    expect(screen.getByText("Settings").className).toMatch(/hidden rail:block/);
  });
});

describe("TASK-1830 — the sidebar does not grow", () => {
  it("carries exactly the approved destinations", () => {
    // Butter's constraint was "i don't want to introduce more menu". The Setup
    // surface is a workspace TAB, so pinning the exact destination set is what
    // proves the constraint was met rather than merely intended.
    //
    // Six here, not eight: Search and Capture are ACTIONS rather than places and
    // live in the Shell foot (Shell.tsx), which SidebarNav does not render. The
    // eight in TASK-1830 AC-1 counts both. Neither is touched by this feature,
    // and a seventh entry here reddens this test.
    //
    // TASK-2381 — the seventh entry is deliberate: Butter asked (2026-10-11)
    // that what automated sources file be the most visible thing in the app,
    // as the FIRST sidebar entry. That request supersedes "no more menu" for
    // this one destination; any other addition still reddens this test.
    //
    // /secrets — the eighth, also deliberate: Butter asked (2026-10-14) for
    // quick access to sensitive_information/ credentials ON the companion and
    // approved the mockup with it under System.
    //
    // /runs — the ninth, also deliberate (TASK-2532): Butter asked (2026-10-19)
    // to see what /choda-autopilot and /choda-burn-backlog runs did "trên
    // companion", and approved the mockup with Runs right under the decide entry.
    //
    // /today — the tenth, also deliberate (TASK-2675, AC-7): Butter asked
    // (2026-10-23) for a daily report on the companion — yesterday, every
    // project's focus, what is outstanding — approved the mockup, and it became
    // the landing page, first in the sidebar.
    //
    // TASK-3593 — the redesign cut (system-design §5): Projects, Conversations,
    // Assistant, Knowledge, Vault, Graph and Sync are gone; Meetings left the
    // Capture page for its own entry; Secrets and Improve moved under Settings.
    //
    // TASK-3598 — Capture is a rail entry (system-design §5), not a foot button:
    // the same eight destinations as before, one of them moved into SidebarNav.
    nav("/today");
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href")).sort()).toEqual([
      "/capture",
      "/decide",
      "/meetings",
      "/runs",
      "/settings/improve",
      "/settings/secrets",
      "/today",
    ]);
  });
});
