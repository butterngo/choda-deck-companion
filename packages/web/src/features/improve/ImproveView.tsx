// TASK-3593 — Settings → Improve. The improve loop (TASK-2352) is per workspace,
// and its screen used to be a tab on each workspace page. That page is gone, so
// the workspace is picked here instead; ImproveTab itself is unchanged and reads
// GET /improve/<id> for whichever workspace is selected.
//
// The pick lives in the URL (`?ws=`) so it survives a refresh and the panel
// param can sit beside it. With no `ws`, the first workspace is shown.
//
// Workspace picker, 2026-12-03: the <select> became a searchable combobox
// (components/WorkspacePicker.tsx) so same-named workspaces ("BE", "FE") read
// as `<project> · <label>` with their cwd. pick() is unchanged.

import { useOutletContext, useSearchParams } from "react-router-dom";
import type { HealthView } from "../../shared/hooks/use-health";
import { useWorkspaces } from "../../shared/hooks/use-workspaces";
import { ErrorState } from "../../shared/components/state/ErrorState";
import { EmptyState } from "../../shared/components/state/EmptyState";
import { Skeleton } from "../../shared/components/state/Skeleton";
import { ImproveTab } from "./ImproveTab";
import { WorkspacePicker } from "./components/WorkspacePicker";

export function ImproveView(): React.JSX.Element {
  const health = useOutletContext<HealthView>();
  const [params, setParams] = useSearchParams();
  const { workspaces: all, isLoading, isError } = useWorkspaces();
  const workspaces = all.filter((w) => w.archivedAt === null);

  const asked = params.get("ws");
  const selected = workspaces.find((w) => w.id === asked) ?? workspaces[0] ?? null;

  function pick(id: string): void {
    const next = new URLSearchParams(params);
    next.set("ws", id);
    setParams(next, { replace: true });
  }

  function body(): React.JSX.Element {
    if (health.conn === "disconnected") {
      return <ErrorState variant="unreachable" description="The workspace list is unavailable — this is not 'no workspaces'." />;
    }
    if (isError) return <ErrorState variant="failed" subject="the workspace list" />;
    if (isLoading) return <Skeleton shape="list" label="Loading workspaces…" />;
    if (selected === null) {
      return (
        <EmptyState
          icon="ti-folders"
          title="No workspaces"
          description="The improve loop runs per workspace, and none is registered."
        />
      );
    }
    // Keyed by workspace: ImproveTab holds per-workspace state (the settings
    // form, an open run) that must not carry over to the next pick.
    return <ImproveTab key={selected.id} workspaceId={selected.id} />;
  }

  return (
    <section aria-label="improve" className="flex min-h-0 flex-1 flex-col">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-medium">Improve</h1>
        {selected !== null && (
          <div className="flex w-full flex-wrap items-center gap-2 text-sm text-zinc-500 sm:w-auto">
            <span aria-hidden="true">Workspace</span>
            <WorkspacePicker workspaces={workspaces} selectedId={selected.id} onPick={pick} />
          </div>
        )}
      </div>
      {body()}
    </section>
  );
}
