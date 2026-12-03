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

/** Options in the open listbox, as their workspace ids. */
function optionIds(): string[] {
  return screen.queryAllByTestId("improve-workspace-option").map((o) => o.getAttribute("data-ws") ?? "");
}

async function openPicker(): Promise<HTMLInputElement> {
  const input = (await screen.findByTestId("improve-workspace")) as HTMLInputElement;
  fireEvent.focus(input);
  return input;
}

function choose(id: string): void {
  const opt = screen.getAllByTestId("improve-workspace-option").find((o) => o.getAttribute("data-ws") === id);
  if (!opt) throw new Error(`no option for ${id}`);
  fireEvent.mouseDown(opt);
}

describe("Settings → Improve (TASK-3593 AC-4)", () => {
  it("renders the Improve tab for the workspace picked in the picker", async () => {
    serve();
    open();
    const input = (await screen.findByTestId("improve-workspace")) as HTMLInputElement;
    // The first live workspace is the default pick; archived ones are not offered.
    expect(input.value).toBe("p · Alpha");
    fireEvent.focus(input);
    expect(optionIds()).toEqual(["ws-a", "ws-b"]);
    await screen.findByTestId("improve-tab");
    expect(await screen.findByText(/Proposal for ws-a/)).toBeTruthy();
    expect(gets).toContain("/api/improve/ws-a");
  });

  it("picking a second workspace issues GET /improve/<second-id> and shows its data", async () => {
    serve();
    open();
    await openPicker();
    await screen.findByText(/Proposal for ws-a/);
    expect(gets).not.toContain("/api/improve/ws-b");

    choose("ws-b");

    await waitFor(() => expect(gets).toContain("/api/improve/ws-b"));
    expect(await screen.findByText(/Proposal for ws-b/)).toBeTruthy();
    expect(screen.queryByText(/Proposal for ws-a/)).toBeNull();
  });

  it("?ws= picks the workspace on arrival", async () => {
    serve();
    open("/settings/improve?ws=ws-b");
    expect(((await screen.findByTestId("improve-workspace")) as HTMLInputElement).value).toBe("p · Beta");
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

// Workspace picker, 2026-12-03 — 45 workspaces, 8 of them "BE": the picker must
// tell same-named workspaces apart and filter by project, label, id or cwd.
const SAME_NAMES: Workspace[] = [
  { id: "pim-be", projectId: "pim", label: "BE", cwd: "C:\\dev\\test\\pim-trading-api", archivedAt: null },
  { id: "pim-fe", projectId: "pim", label: "FE", cwd: "C:\\dev\\test\\remote-pim-portal", archivedAt: null },
  { id: "wms-be", projectId: "wms", label: "BE", cwd: "C:\\dev\\wms\\warehouse-api", archivedAt: null },
  { id: "wms-fe", projectId: "wms", label: "FE", cwd: "C:\\dev\\wms\\warehouse-web", archivedAt: null },
  {
    id: "choda-deck-companion",
    projectId: "choda-deck",
    label: "Companion",
    cwd: "C:\\dev\\choda-deck-companion",
    archivedAt: null,
  },
];

describe("Settings → Improve workspace picker (2026-12-03)", () => {
  it("two workspaces labelled BE in different projects read as `pim · BE` and `wms · BE`, with their cwd", async () => {
    serve(SAME_NAMES);
    open();
    await openPicker();
    const texts = screen.getAllByTestId("improve-workspace-option").map((o) => o.textContent ?? "");
    expect(texts.some((t) => t.includes("pim · BE") && t.includes("pim-trading-api"))).toBe(true);
    expect(texts.some((t) => t.includes("wms · BE") && t.includes("warehouse-api"))).toBe(true);
    expect(screen.getByRole("option", { name: /pim · BE/ })).not.toBe(screen.getByRole("option", { name: /wms · BE/ }));
  });

  it("typing a project filters to that project; typing part of a cwd filters too", async () => {
    serve(SAME_NAMES);
    open();
    const input = await openPicker();
    fireEvent.change(input, { target: { value: "WMS" } });
    expect(optionIds()).toEqual(["wms-be", "wms-fe"]);

    fireEvent.change(input, { target: { value: "remote-pim" } });
    expect(optionIds()).toEqual(["pim-fe"]);

    fireEvent.change(input, { target: { value: "nothing-like-this" } });
    expect(optionIds()).toEqual([]);
    expect(screen.getByTestId("improve-workspace-none")).toBeTruthy();
  });

  it("picking a filtered option issues GET /improve/<id> for it and keeps it on top", async () => {
    serve(SAME_NAMES);
    open();
    const input = await openPicker();
    await screen.findByText(/Proposal for pim-be/);
    fireEvent.change(input, { target: { value: "wms" } });
    choose("wms-be");

    await waitFor(() => expect(gets).toContain("/api/improve/wms-be"));
    expect(await screen.findByText(/Proposal for wms-be/)).toBeTruthy();
    expect(input.value).toBe("wms · BE");
    fireEvent.focus(input);
    expect(optionIds()[0]).toBe("wms-be");
  });

  it("is keyboard usable: ArrowDown + Enter picks, Escape closes without picking", async () => {
    serve(SAME_NAMES);
    open();
    const input = await openPicker();
    await screen.findByText(/Proposal for pim-be/);
    expect(input.getAttribute("aria-expanded")).toBe("true");

    fireEvent.change(input, { target: { value: "be" } });
    // pim-be (selected, on top) then wms-be; ArrowDown moves to the second.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const active = input.getAttribute("aria-activedescendant");
    expect(active && document.getElementById(active)?.getAttribute("data-ws")).toBe("wms-be");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(gets).toContain("/api/improve/wms-be"));

    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
