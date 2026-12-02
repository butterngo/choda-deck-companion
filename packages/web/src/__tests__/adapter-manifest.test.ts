// TASK-3201 — "this adapter has no such route" comes from the adapter's /healthz
// route manifest, never from a 404 body. An adapter that predates the manifest
// refuses nothing: the call goes ahead as it did before.

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  AdapterRouteMissingError,
  UnknownWorkspaceError,
  requireRoute,
  resetAdapterManifest,
} from "../shared/api/fetch";
import { fetchAgents, fetchProcesses } from "../features/runs/api";
import { fetchHealth } from "../shared/api/health";

type Reply = { status: number; body: unknown };

const json = (r: Reply): Response =>
  new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });

const AGENTS_OK: Reply = { status: 200, body: { agents: [], unreadable: 0 } };

let calls: string[];

function serve(replies: Record<string, Reply>): void {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const path = String(input).replace(/^\/api/, "").split("?")[0] ?? "";
    calls.push(path);
    const reply = replies[path];
    if (!reply) throw new TypeError("fetch failed");
    return json(reply);
  });
}

const manifest = (routes: string[]): Reply => ({
  status: 200,
  body: { ok: true, routes, bundle: "C:/x/dist/companion-server.cjs", pid: 42 },
});

beforeEach(() => resetAdapterManifest());

afterEach(() => {
  vi.unstubAllGlobals();
  resetAdapterManifest();
});

describe("adapter route manifest", () => {
  it("a manifest lacking runs.list refuses runs.list, naming the route id", async () => {
    serve({ "/healthz": manifest(["status.healthz", "runs.agents"]) });
    const err = await requireRoute("runs.list").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AdapterRouteMissingError);
    expect((err as AdapterRouteMissingError).route).toBe("runs.list");
    await expect(requireRoute("runs.agents")).resolves.toBe(true);
  });

  it("a Runs call whose route is not in the manifest throws before calling it", async () => {
    serve({ "/healthz": manifest(["status.healthz", "runs.list"]), "/agents": AGENTS_OK });
    const err = await fetchAgents().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AdapterRouteMissingError);
    expect((err as AdapterRouteMissingError).route).toBe("runs.agents");
    expect(calls).toEqual(["/healthz"]);
  });

  it("reads /healthz once for many calls", async () => {
    serve({ "/healthz": manifest(["runs.agents"]), "/agents": AGENTS_OK });
    await fetchAgents();
    await fetchAgents();
    await fetchAgents();
    expect(calls.filter((c) => c === "/healthz")).toHaveLength(1);
  });

  it("a confirmed route's 404 is that route's own: an unknown workspace", async () => {
    serve({
      "/healthz": manifest(["runs.processes"]),
      "/processes": { status: 404, body: { error: "anything" } },
    });
    const err = await fetchProcesses("gone").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnknownWorkspaceError);
    expect((err as UnknownWorkspaceError).workspaceId).toBe("gone");
  });

  it("an adapter whose /healthz has no routes refuses nothing and calls the route", async () => {
    serve({ "/healthz": { status: 200, body: { ok: true } }, "/agents": AGENTS_OK });
    await expect(fetchAgents()).resolves.toEqual({ agents: [], unreadable: 0 });
    expect(calls).toEqual(["/healthz", "/agents"]);
  });

  it("on such an adapter a 404 is reported as a failed read, not a guess", async () => {
    serve({
      "/healthz": { status: 200, body: { ok: true } },
      "/agents": { status: 404, body: { error: "route-not-found" } },
      "/processes": { status: 404, body: { error: "anything" } },
    });
    const agents = await fetchAgents().catch((e: unknown) => e);
    expect(agents).not.toBeInstanceOf(AdapterRouteMissingError);
    expect((agents as Error).message).toBe("GET /agents failed: 404");
    const processes = await fetchProcesses("w").catch((e: unknown) => e);
    expect(processes).not.toBeInstanceOf(UnknownWorkspaceError);
    expect((processes as Error).message).toBe("GET /processes failed: 404");
  });

  it("an unreachable /healthz is not cached; the next call asks again", async () => {
    serve({ "/agents": AGENTS_OK });
    await expect(fetchAgents()).resolves.toBeTruthy();
    serve({ "/healthz": manifest([]), "/agents": AGENTS_OK });
    await expect(fetchAgents()).rejects.toBeInstanceOf(AdapterRouteMissingError);
  });

  it("a failed health poll (connection dropped) drops the cached manifest", async () => {
    serve({ "/healthz": manifest([]), "/agents": AGENTS_OK });
    await expect(fetchAgents()).rejects.toBeInstanceOf(AdapterRouteMissingError);
    serve({ "/healthz": manifest(["runs.agents"]), "/agents": AGENTS_OK });
    await expect(fetchAgents()).rejects.toBeInstanceOf(AdapterRouteMissingError);
    await expect(fetchHealth()).rejects.toThrow();
    await expect(fetchAgents()).resolves.toBeTruthy();
  });
});
