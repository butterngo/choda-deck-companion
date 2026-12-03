// TASK-3593 — DetailPanel, mounted by the REAL Shell over the REAL route table,
// in a hash router so the `panel` param is read off window.location.hash the way
// the app reads it. fetch is stubbed per URL, so the panel's own reads
// (GET /tasks/:id, GET /conversations/:id) are the real react-query path.

import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HashRouter, useRoutes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConversationDetail } from "../shared/api/conversations";
import type { RunItem, RunsPayload } from "../features/runs/api";
import type { TaskDetail } from "../shared/api/tasks";
import { routes } from "../router";

const TASK: TaskDetail = {
  id: "TASK-11",
  projectId: "p",
  parentTaskId: null,
  title: "Fold the task page into a panel",
  status: "READY",
  priority: "high",
  labels: [],
  body: null,
  blockedBy: [],
};

const THREAD: ConversationDetail = {
  conversation: {
    id: "CONV-7",
    projectId: "choda-deck",
    title: "Ship or wait",
    status: "open",
    createdBy: "Butter",
    decisionSummary: null,
    signedOff: [],
    createdAt: "2026-12-01T00:00:00.000Z",
    decidedAt: null,
  },
  messages: [
    {
      id: "MSG-1",
      conversationId: "CONV-7",
      authorName: "Claude",
      content: "The panel keeps the list mounted.",
      kind: "message",
      readBy: [],
      createdAt: "2026-12-01T00:00:01.000Z",
    },
  ],
  participants: [{ conversationId: "CONV-7", name: "Claude" }],
};

const ITEM: RunItem = {
  id: "TASK-11",
  title: TASK.title,
  status: "TODO",
  ac: { ticked: 0, total: 0, humanOpen: [] },
  commit: null,
  tests: null,
  activeSince: null,
  deps: [],
};

const RUNS: RunsPayload = {
  runs: [
    {
      goal: { id: "TASK-10", title: "Goal TASK-10", status: "READY", projectId: "p" },
      project: { id: "p", name: "P" },
      state: "running",
      stage: "working",
      failedAt: null,
      prUrls: [],
      items: [ITEM],
      notices: [],
      lastActivityAt: "2026-12-02T10:00:00Z",
    },
  ],
  otherNotices: [],
};

let requests: string[] = [];

function serve(over: Record<string, () => Response | Promise<Response>> = {}): void {
  requests = [];
  const json = (b: unknown, status = 200): Response =>
    new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", async (input: RequestInfo) => {
    const url = String(input);
    requests.push(url);
    for (const [suffix, reply] of Object.entries(over)) if (url.endsWith(suffix)) return reply();
    if (url.endsWith("/sync/health")) return json({ loopAlive: true, lastPullAgeSec: 1, jwtState: "refresh", reachable: true });
    if (url.endsWith("/inbox/pending")) return json({ items: [] });
    if (url.endsWith("/attention")) return json({ sessions: [] });
    if (url.endsWith("/runs")) return json(RUNS);
    if (url.endsWith("/tasks/TASK-11")) return json(TASK);
    if (url.endsWith("/conversations/CONV-7")) return json(THREAD);
    return json({ error: "not found" }, 404);
  });
}

function App(): React.JSX.Element | null {
  return useRoutes(routes);
}

function open(hash: string): void {
  window.location.hash = hash;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HashRouter>
        <App />
      </HashRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("DetailPanel from Runs (TASK-3593 AC-5)", () => {
  it("clicking a task id on a Runs card opens the task, sets panel=task:<id>, and keeps the list", async () => {
    serve();
    open("#/runs");
    const card = await screen.findByTestId("run-TASK-10");
    fireEvent.click(within(card).getByRole("tab", { name: "Items" }));
    // The flow box is labelled with the task id; it is the id a reader clicks.
    fireEvent.click(await within(card).findByRole("link", { name: /^TASK-11 / }));

    const panel = await screen.findByTestId("detail-panel");
    expect(await within(panel).findByText(TASK.title)).toBeTruthy();
    expect(window.location.hash).toBe("#/runs?panel=task:TASK-11");
    expect(requests.some((u) => u.endsWith("/api/tasks/TASK-11"))).toBe(true);
    // The list stayed mounted behind the panel.
    expect(screen.getByTestId("run-TASK-10")).toBeTruthy();
    expect(screen.getByTestId("run-item-TASK-11")).toBeTruthy();
  });

  it("the close button clears the param and removes the panel, leaving Runs", async () => {
    serve();
    open("#/runs?panel=task:TASK-11");
    const panel = await screen.findByTestId("detail-panel");
    await within(panel).findByText(TASK.title);
    fireEvent.click(within(panel).getByRole("button", { name: "Close panel" }));
    await waitFor(() => expect(screen.queryByTestId("detail-panel")).toBeNull());
    expect(window.location.hash).toBe("#/runs");
    expect(screen.getByTestId("run-TASK-10")).toBeTruthy();
  });
});

// AC-6. Decide has no conversation entry point today (its items are inbox rows
// and Claude sessions, neither of which carries a conversation id), so the
// panel is opened by its param, on the Decide screen, as a link would open it.
describe("DetailPanel for a conversation (TASK-3593 AC-6)", () => {
  it("panel=conversation:<id> over Decide renders the thread's messages from GET /conversations/:id", async () => {
    serve();
    open("#/decide?panel=conversation:CONV-7");
    const panel = await screen.findByTestId("detail-panel");
    expect(await within(panel).findByText("The panel keeps the list mounted.")).toBeTruthy();
    expect(within(panel).getByText("Ship or wait")).toBeTruthy();
    expect(requests.some((u) => u.endsWith("/api/conversations/CONV-7"))).toBe(true);
    // Decide itself is still on screen.
    expect(screen.getByRole("heading", { level: 1, name: "Needs your decision" })).toBeTruthy();
  });
});

describe("DetailPanel states", () => {
  it("a task the API cannot read renders the failure state, not a blank panel", async () => {
    serve({ "/tasks/TASK-404": () => new Response("{}", { status: 404 }) });
    open("#/today?panel=task:TASK-404");
    const panel = await screen.findByTestId("detail-panel");
    expect(await within(panel).findByText(/Couldn’t load task TASK-404/)).toBeTruthy();
  });

  it("shows a skeleton while the task is loading", async () => {
    serve({ "/tasks/TASK-11": () => new Promise<Response>(() => {}) });
    open("#/today?panel=task:TASK-11");
    const panel = await screen.findByTestId("detail-panel");
    expect(within(panel).getByTestId("skeleton")).toBeTruthy();
  });

  it("a panel value that names nothing renders the empty state", async () => {
    serve();
    open("#/today?panel=nonsense");
    const panel = await screen.findByTestId("detail-panel");
    expect(within(panel).getByTestId("empty-state").textContent).toContain("Nothing to show");
  });

  it("CONTROL: no panel param, no panel", async () => {
    serve();
    open("#/today");
    await screen.findByRole("heading", { level: 1, name: "Today" });
    expect(screen.queryByTestId("detail-panel")).toBeNull();
  });
});

describe("DetailPanel from Decide (TASK-3593 AC-6)", () => {
  // Decide items name their thread in plain text, so the id itself is the link.
  // The id inside the code span must stay literal: that one is quoted, not referred to.
  const PENDING = {
    items: [
      {
        id: "INBOX-1",
        source: "loop",
        workspaceId: "main",
        title: "🟡 needs a decision",
        content: "🟡 needs a decision — see CONV-7 before `CONV-8` lands",
        createdAt: "2026-12-02T10:00:00Z",
      },
    ],
  };

  it("clicking a conversation id in a Decide item opens its messages and keeps the list", async () => {
    serve({
      "/inbox/pending": () =>
        new Response(JSON.stringify(PENDING), { headers: { "content-type": "application/json" } }),
    });
    open("#/decide");
    const row = await screen.findByTestId("decide-item-INBOX-1");
    expect(within(row).queryByRole("link", { name: "CONV-8", hidden: true })).toBeNull();
    fireEvent.click(within(row).getByRole("link", { name: "CONV-7", hidden: true }));

    const panel = await screen.findByTestId("detail-panel");
    expect(await within(panel).findByText(THREAD.messages[0]!.content)).toBeTruthy();
    expect(window.location.hash).toBe("#/decide?panel=conversation:CONV-7");
    expect(requests.some((u) => u.endsWith("/api/conversations/CONV-7"))).toBe(true);
    expect(screen.getByTestId("decide-item-INBOX-1")).toBeTruthy();
  });
});
