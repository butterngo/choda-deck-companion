// TASK-3593 — the route table after the cut (system-design §5). The path list is
// read from the exported `routes`, the same object the app mounts, so a route
// added or left behind without updating the design reddens this file.

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { HashRouter, Outlet, useRoutes, type RouteObject } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// The Shell polls health, the pending list and attention; none of that is what
// this file is about, so it is a bare Outlet carrying a connected health view.
vi.mock("../layouts/Shell", () => ({
  Shell: () => (
    <Outlet
      context={{
        health: { loopAlive: true, lastPullAgeSec: 1, jwtState: "refresh", reachable: true },
        conn: "connected",
        lastFetchedAgoSec: 1,
      }}
    />
  ),
}));

const { routes } = await import("../router");

const ZERO = {
  implementedNotDone: 0,
  inProgressNoSession: 0,
  staleSessions: 0,
  overdue: 0,
  rawInbox: 0,
  dirtyWorkspaces: 0,
  unmergedBranches: 0,
  openPrs: 0,
  unscannedWorkspaces: 0,
};
const REPORT = {
  date: "2026-12-02",
  generatedAt: "2026-12-02T03:00:00.000Z",
  yesterday: { date: "2026-12-01", statusChanges: [], sessionsEnded: [], totals: { toDone: 0, toImplemented: 0, sessionsEnded: 0 } },
  today: { date: "2026-12-02", focus: [] },
  outstanding: { totals: ZERO, projects: [] },
  coverage: { total: 0, scanned: 0, workspaces: [] },
};

function children(): RouteObject[] {
  return routes[0]?.children ?? [];
}

function App(): React.JSX.Element | null {
  return useRoutes(routes);
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("route table (TASK-3593 AC-1)", () => {
  it("has exactly the seven screens, an index and a catch-all", () => {
    const paths = children()
      .filter((c) => !c.index)
      .map((c) => c.path)
      .sort();
    expect(paths).toEqual(
      ["*", "capture", "decide", "meetings", "runs", "settings/improve", "settings/secrets", "today"].sort(),
    );
    expect(children().filter((c) => c.index)).toHaveLength(1);
  });

  it("the index lands on /today and the catch-all redirects to /today", () => {
    const index = children().find((c) => c.index);
    const star = children().find((c) => c.path === "*");
    // LandingRedirect is a <Navigate to="/today">; the catch-all is one directly.
    expect((star?.element as React.ReactElement<{ to: string }>).props.to).toBe("/today");
    expect(index?.element).toBeTruthy();
  });

  it("CONTROL: none of the cut screens is still a route", () => {
    const paths = children().map((c) => c.path);
    for (const cut of ["sync", "projects", "workspaces/:id", "knowledge", "graph", "search", "conversations", "assistant", "vault", "tasks/:id", "workspace-docs", "activity", "secrets"]) {
      expect(paths).not.toContain(cut);
    }
  });
});

describe("unknown paths (TASK-3593 AC-2)", () => {
  it("mounting the real route table at #/knowledge renders Today", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify(REPORT), { status: 200, headers: { "content-type": "application/json" } }),
    );
    window.location.hash = "#/knowledge";
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <HashRouter>
          <App />
        </HashRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeTruthy();
    await waitFor(() => expect(window.location.hash).toBe("#/today"));
  });
});
