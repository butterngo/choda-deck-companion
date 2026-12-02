// TASK-3593 — Settings → Improve: the improve loop moved off the (removed)
// workspace page onto its own route with a workspace picker. Mounted through the
// REAL route table at /settings/improve; fetch is stubbed per URL so the pick is
// proven by the request the adapter would receive, GET /improve/<id>.

import { describe, it, expect, vi, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Outlet, useRoutes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ImproveOverview } from "../api";
import type { Workspace } from "../../../shared/api/workspaces";

vi.mock("../../../layouts/Shell", () => ({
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

const { routes } = await import("../../../router");

const WORKSPACES: Workspace[] = [
  { id: "ws-a", projectId: "p", label: "Alpha", cwd: "C:/a", archivedAt: null },
  { id: "ws-b", projectId: "p", label: "Beta", cwd: "C:/b", archivedAt: null },
  { id: "ws-old", projectId: "p", label: "Archived", cwd: "C:/o", archivedAt: "2026-01-01T00:00:00Z" },
];

function overview(ws: string): ImproveOverview {
  return {
    config: {
      mode: "manual",
      url: "http://localhost:5173",
      startCmd: "pnpm dev",
      testCmd: "pnpm test",
      pages: ["/#/today"],
      flows: [],
      criteria: [{ name: "Test pass rate", by: "auto", measure: "test", target: "100%" }],
      model: "sonnet",
      maxProposals: 3,
      stopAfterFlat: 3,
    },
    configError: null,
    scorecards: [],
    runs: [],
    rejected: [],
    // The proposal text names the workspace, so what is ON SCREEN proves which
    // workspace's data the tab is showing — not only which request went out.
    proposals: [{ id: `INBOX-${ws}`, content: `[improve:${ws}] Proposal for ${ws}`, status: "raw", createdAt: "2026-12-01T08:00:00Z" }],
  };
}

let gets: string[] = [];

function serve(workspaces: Workspace[] = WORKSPACES): void {
  gets = [];
  vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
    const url = String(input);
    if ((init?.method ?? "GET") === "GET") gets.push(url);
    const json = (b: unknown, status = 200): Response =>
      new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.endsWith("/workspaces")) return json({ workspaces });
    const m = /\/improve\/([^/]+)$/.exec(url);
    if (m?.[1]) return json(overview(decodeURIComponent(m[1])));
    return json({ error: "not found" }, 404);
  });
}

function App(): React.JSX.Element | null {
  return useRoutes(routes);
}

function open(path = "/settings/improve"): void {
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
});

describe("Settings → Improve (TASK-3593 AC-4)", () => {
  it("renders the Improve tab for the workspace picked in its <select>", async () => {
    serve();
    open();
    const select = (await screen.findByTestId("improve-workspace")) as HTMLSelectElement;
    // The first live workspace is the default pick; archived ones are not offered.
    expect(select.value).toBe("ws-a");
    expect([...select.options].map((o) => o.value)).toEqual(["ws-a", "ws-b"]);
    await screen.findByTestId("improve-tab");
    expect(await screen.findByText(/Proposal for ws-a/)).toBeTruthy();
    expect(gets).toContain("/api/improve/ws-a");
  });

  it("picking a second workspace issues GET /improve/<second-id> and shows its data", async () => {
    serve();
    open();
    const select = await screen.findByTestId("improve-workspace");
    await screen.findByText(/Proposal for ws-a/);
    expect(gets).not.toContain("/api/improve/ws-b");

    fireEvent.change(select, { target: { value: "ws-b" } });

    await waitFor(() => expect(gets).toContain("/api/improve/ws-b"));
    expect(await screen.findByText(/Proposal for ws-b/)).toBeTruthy();
    expect(screen.queryByText(/Proposal for ws-a/)).toBeNull();
  });

  it("?ws= picks the workspace on arrival", async () => {
    serve();
    open("/settings/improve?ws=ws-b");
    expect(((await screen.findByTestId("improve-workspace")) as HTMLSelectElement).value).toBe("ws-b");
    expect(await screen.findByText(/Proposal for ws-b/)).toBeTruthy();
    expect(gets).not.toContain("/api/improve/ws-a");
  });

  it("no workspaces renders the empty state and no improve request", async () => {
    serve([]);
    open();
    expect((await screen.findByTestId("empty-state")).textContent).toContain("No workspaces");
    expect(gets.some((u) => u.includes("/improve/"))).toBe(false);
  });
});
