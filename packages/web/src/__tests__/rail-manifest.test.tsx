// TASK-3598 — the rail's badges and the route-manifest check (system-design §5,
// §7), through the REAL Shell and the REAL route table. Only fetch is stubbed:
// the badges, the banner and each screen's gate all read the adapter's answers.

import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useRoutes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { routes } from "../router";
import { ALL_REQUIRED_ROUTES, FEATURE_ROUTES } from "../feature-routes";
import { fetchAdapterManifest, resetAdapterManifest } from "../shared/api/fetch";
import { missingRoutes } from "../shared/lib/route-manifest";
import type { Run, RunState, RunsPayload } from "../features/runs/api";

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
  today: {
    date: "2026-12-02",
    focus: [
      {
        projectId: "choda-deck",
        tier: "in-progress",
        focus: { id: "TASK-77", title: "Ship the new rail", status: "IN-PROGRESS", priority: null, dueDate: null, blockedBy: [] },
        also: [],
        awaitingClose: [],
        resume: null,
        workspace: null,
      },
    ],
  },
  outstanding: { totals: ZERO, projects: [] },
  coverage: { total: 0, scanned: 0, workspaces: [] },
};

const PENDING_ITEM = (n: number) => ({
  id: `INBOX-${n}`,
  source: "activity-digest",
  workspaceId: null,
  title: `item ${n}`,
  content: `[activity-digest] item ${n}`,
  createdAt: "2026-12-01T00:00:00Z",
});

function run(n: number, state: RunState): Run {
  return {
    goal: { id: `TASK-${n}`, title: `goal ${n}`, status: "IN-PROGRESS", projectId: "choda-deck" },
    project: { id: "choda-deck", name: "choda-deck" },
    state,
    stage: "working",
    failedAt: null,
    prUrls: [],
    items: [],
    notices: [],
    lastActivityAt: "2026-12-01T00:00:00Z",
  };
}

interface Adapter {
  pending?: number;
  runs?: RunState[];
  /** `null` = a pre-manifest adapter (no `routes` key). */
  routes?: readonly string[] | null;
}

function serve({ pending = 0, runs = [], routes = ALL_REQUIRED_ROUTES }: Adapter): void {
  vi.stubGlobal("fetch", async (input: RequestInfo) => {
    const url = String(input);
    const json = (body: unknown): Response =>
      new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (url.endsWith("/healthz")) return json(routes === null ? { ok: true } : { ok: true, routes });
    if (url.endsWith("/sync/health")) {
      return json({ loopAlive: true, lastPullAgeSec: 1, jwtState: "refresh", reachable: true });
    }
    if (url.includes("/daily-report")) return json(REPORT);
    if (url.endsWith("/inbox/pending")) {
      return json({ items: Array.from({ length: pending }, (_, i) => PENDING_ITEM(i + 1)) });
    }
    if (url.endsWith("/runs")) {
      const payload: RunsPayload = { runs: runs.map((s, i) => run(i + 1, s)), otherNotices: [] };
      return json(payload);
    }
    if (url.endsWith("/attention")) return json({ sessions: [] });
    return new Response("not found", { status: 404 });
  });
}

function App(): React.JSX.Element | null {
  return useRoutes(routes);
}

function open(path: string): void {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  // The manifest is cached per adapter connection, module-wide.
  resetAdapterManifest();
});

describe("rail badges (TASK-3598 AC-2, AC-3)", () => {
  it("Decide shows 5 with five pending items", async () => {
    serve({ pending: 5 });
    open("/today");
    await waitFor(() => expect(screen.getByTestId("nav-decide-badge").textContent).toBe("5"));
  });

  it("Decide shows no badge with zero pending items", async () => {
    serve({ pending: 0, runs: ["halted"] });
    open("/today");
    // Wait for the data the badges are built from, then assert absence: the
    // Runs badge proves the Shell's queries have answered.
    await waitFor(() => expect(screen.getByTestId("nav-runs-badge").textContent).toBe("1"));
    expect(screen.queryByTestId("nav-decide-badge")).toBeNull();
  });

  it("Runs shows 2 with two halted runs and three running", async () => {
    serve({ runs: ["halted", "running", "halted", "running", "running"] });
    open("/today");
    await waitFor(() => expect(screen.getByTestId("nav-runs-badge").textContent).toBe("2"));
    const runsLink = screen.getByTestId("nav-runs");
    expect(runsLink.getAttribute("href")).toBe("/runs");
    expect(within(runsLink).getByTestId("nav-runs-badge")).toBeTruthy();
  });

  it("CONTROL: no halted run → no Runs badge", async () => {
    serve({ pending: 1, runs: ["running", "finished", "waiting-merge"] });
    open("/today");
    await waitFor(() => expect(screen.getByTestId("nav-decide-badge").textContent).toBe("1"));
    expect(screen.queryByTestId("nav-runs-badge")).toBeNull();
  });
});

describe("route manifest (TASK-3598 AC-4, AC-5)", () => {
  const withoutRunsList = ALL_REQUIRED_ROUTES.filter((id) => id !== "runs.list");

  it("a manifest without runs.list names it in the banner and gates the Runs screen", async () => {
    serve({ routes: withoutRunsList });
    open("/runs");
    const banner = await screen.findByTestId("adapter-banner");
    expect(banner.textContent).toContain("adapter is older than this app: missing runs.list");
    const gap = screen.getByTestId("capability-gap");
    expect(gap.textContent).toContain("runs.list");
    expect(within(gap).getByRole("heading", { level: 1, name: "Runs" })).toBeTruthy();
  });

  it("with the same manifest, Today still renders its data", async () => {
    serve({ routes: withoutRunsList });
    open("/today");
    expect(await screen.findByText("Ship the new rail")).toBeTruthy();
    await screen.findByTestId("adapter-banner");
    expect(screen.queryByTestId("capability-gap")).toBeNull();
  });

  it("a manifest listing every required id renders no banner", async () => {
    serve({ routes: ALL_REQUIRED_ROUTES, pending: 1 });
    open("/today");
    expect(await screen.findByText("Ship the new rail")).toBeTruthy();
    // The manifest the Shell reads has answered (the cached promise), and the
    // render after it has run; the test above is the control that this wait
    // is long enough for a banner to appear.
    expect((await fetchAdapterManifest()).routes).toHaveLength(ALL_REQUIRED_ROUTES.length);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByTestId("adapter-banner")).toBeNull();
    expect(screen.queryByTestId("capability-gap")).toBeNull();
  });

  it("a pre-manifest adapter (no routes) shows no banner and Runs renders normally", async () => {
    serve({ routes: null, runs: ["running"] });
    open("/runs");
    expect(await screen.findByRole("heading", { level: 1, name: "Runs" })).toBeTruthy();
    expect((await fetchAdapterManifest()).routes).toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByTestId("adapter-banner")).toBeNull();
    expect(screen.queryByTestId("capability-gap")).toBeNull();
  });
});

describe("missingRoutes", () => {
  it("lists the required ids the manifest lacks, in order", () => {
    expect(missingRoutes(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
  });

  it("refuses nothing when the manifest is unknown", () => {
    expect(missingRoutes(["a"], null)).toEqual([]);
    expect(missingRoutes(["a"], undefined)).toEqual([]);
  });

  it("every feature declares its ids, and runs needs runs.list", () => {
    for (const ids of Object.values(FEATURE_ROUTES)) expect(ids.length).toBeGreaterThan(0);
    expect(FEATURE_ROUTES.runs).toContain("runs.list");
    expect(new Set(ALL_REQUIRED_ROUTES).size).toBe(ALL_REQUIRED_ROUTES.length);
  });
});
