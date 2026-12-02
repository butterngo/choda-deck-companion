// TASK-1597 AC-1 — Capture renders the shared EmptyState primitive while idle.
// (Graph and Search were covered here too until TASK-3593 removed them.)
//
// The discriminator is the primitive's own testid, not the copy: a view that
// went back to a bare `<p>` would still render the same words and pass a text
// assertion, so this asserts `empty-state` is actually present.

import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { HealthView } from "../../../shared/hooks/use-health";

const outletValue: HealthView = {
  health: { loopAlive: true, lastPullAgeSec: 5, jwtState: "refresh", reachable: true },
  conn: "connected",
  lastFetchedAgoSec: 2,
};

vi.mock("react-router-dom", async (orig) => ({
  ...(await orig<typeof import("react-router-dom")>()),
  useOutletContext: () => outletValue,
}));
vi.mock("../hooks/use-workspace", () => ({
  useWorkspace: () => ({ workspaceId: "w1", setWorkspaceId: vi.fn() }),
}));
vi.mock("../../../shared/hooks/use-workspaces", () => ({
  useWorkspaces: () => ({ workspaces: [{ id: "w1", projectId: "choda-deck" }] }),
}));

const { CaptureView } = await import("../CaptureView");

describe("CaptureView state branches", () => {
  it("renders EmptyState while idle, not bare instruction text", () => {
    render(<CaptureView />);
    expect(screen.getByTestId("empty-state")).toBeInTheDocument();
  });

  // TASK-3593 — Meetings moved to its own route; Capture is capture only.
  it("no longer renders the meetings tab or list", () => {
    render(<CaptureView />);
    expect(screen.queryByRole("tab", { name: "Meeting" })).toBeNull();
    expect(screen.queryByTestId("meetings-list")).toBeNull();
    expect(screen.queryByRole("button", { name: /Record meeting/ })).toBeNull();
  });
});
