// TASK-1595 — the app frame: a grouped sidebar (replacing TASK-858's eight flat
// tabs) plus the layout contract that stops views doing their own viewport math.
//
// The contract, in one line: THE SHELL OWNS WIDTH AND SCROLL. `<main>` is the
// single scrolling container for view content; a view renders content and never
// sets `calc(100vh - …)` to bound itself. Those clamps (TASK-1574) were a
// symptom of this contract being absent.
//
// The 1024px page cap from TASK-857 is removed — see that task's note. It is the
// direct cause of the cramped two-pane views this frame exists to fix.
//
// TASK-1626 — the sidebar also collapses on demand, not only by viewport. The
// state lives on this element as `data-collapsed` so descendants can react with
// `group-data-*` variants; the `rail:` breakpoint classes stay exactly as they
// were, because the manual state layers on top of the automatic one rather than
// replacing it.
//
// TASK-3593 — DetailPanel sits to the right of <main> and renders nothing until
// the hash carries `?panel=task:<id>` or `?panel=conversation:<id>`.
//
// TASK-3598 — the rail of system-design §5: Capture moved from the foot into the
// rail, Runs got a halted badge, and a banner over <main> names any route id the
// connected adapter lacks (§7). The Shell reads the same query keys the Decide
// and Runs screens poll (usePending, useRuns), so the badges add no second poll.

import { Outlet } from "react-router-dom";
import { useHealth } from "../shared/hooks/use-health";
import { useSidebar } from "../shared/hooks/use-sidebar";
import { StatusBar } from "../shared/components/StatusBar";
import { SidebarNav } from "../shared/components/nav/SidebarNav";
import { ThemeSwitch } from "../shared/components/nav/ThemeSwitch";
import { usePending } from "../shared/hooks/use-pending";
import { RecorderProvider } from "../shared/hooks/use-recorder";
import { RecordingIndicator } from "../shared/components/RecordingIndicator";
import { DetailPanel } from "../shared/components/DetailPanel";
import { AdapterBanner } from "../shared/components/AdapterBanner";
import { haltedCount, useRuns } from "../features/runs/hooks/use-runs";
import { ALL_REQUIRED_ROUTES } from "../feature-routes";

export function Shell(): React.JSX.Element {
  const view = useHealth();
  const sidebar = useSidebar();
  const pending = usePending();
  const runs = useRuns();

  // TASK-1966 — the recorder wraps the whole frame, not a view. A MediaRecorder
  // owned by a view dies when that view unmounts, which is every navigation.
  return (
    <RecorderProvider>
    <div
      className="h-screen flex overflow-hidden group/shell"
      data-collapsed={sidebar.collapsed}
    >
      <aside
        data-testid="sidebar"
        className="w-14 rail:w-[216px] rail:group-data-[collapsed=true]/shell:w-14 flex-none flex flex-col min-h-0 bg-zinc-50 dark:bg-zinc-950 border-r border-zinc-200 dark:border-zinc-800"
      >
        {/* ONE toggle, not two. An earlier pass had a header button and a
            separate collapsed-mode button, which meant two controls answering
            to "Expand sidebar" — a screen reader hears the same name twice and
            cannot tell which does what. The header simply becomes a column
            when there is no room for a row. */}
        <div className="flex flex-col rail:flex-row rail:group-data-[collapsed=true]/shell:flex-col items-center rail:group-data-[collapsed=true]/shell:items-center gap-2 px-2 rail:px-3.5 rail:group-data-[collapsed=true]/shell:px-2 pt-3.5 pb-2.5">
          <span className="grid place-items-center w-5 h-5 flex-none rounded bg-blue-600 text-white text-[11px] font-medium">
            C
          </span>
          <span className="font-medium sr-only rail:not-sr-only rail:group-data-[collapsed=true]/shell:sr-only">
            Companion
          </span>

          {/* Below the rail breakpoint there is nothing to expand into, so the
              control is hidden rather than left promising something it cannot
              do. The viewport wins there — see use-sidebar. */}
          <button
            type="button"
            data-testid="sidebar-toggle"
            onClick={sidebar.toggle}
            aria-expanded={!sidebar.collapsed}
            aria-controls="sidebar-nav"
            className="hidden rail:flex rail:ml-auto rail:group-data-[collapsed=true]/shell:ml-0 flex-none p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
          >
            <i
              className={`ti ${sidebar.collapsed ? "ti-layout-sidebar-left-expand" : "ti-layout-sidebar-left-collapse"}`}
              aria-hidden="true"
            />
            {/* The name says what the click will DO, which is what a screen
                reader user needs — not what the sidebar currently is. */}
            <span className="sr-only">
              {sidebar.collapsed ? "Expand sidebar" : "Collapse sidebar"}
            </span>
          </button>
        </div>

        <SidebarNav counts={{ decide: pending.items.length, runs: haltedCount(runs.data) }} />

        {/* Health is ambient status, so it lives at the foot of the chrome
            rather than as a full-width strip across the app. A banner over the
            content is reserved for something you should act on. */}
        <div className="flex-none border-t border-zinc-200 dark:border-zinc-800">
          <StatusBar view={view} />
          {/* TASK-2482 — `sidebar.collapsed` already folds in the viewport, so
              the rail gets the one-button form. Capture sat above it until
              TASK-3598 made it a rail entry. */}
          <div className="px-1.5 rail:px-2.5 rail:group-data-[collapsed=true]/shell:px-1.5 pb-2.5 flex flex-col">
            <ThemeSwitch collapsed={sidebar.collapsed} />
          </div>
        </div>
      </aside>

      {/* TASK-1623 — the shell hands each view the exact height it has, and the
          view decides whether to scroll as a page or fill and scroll inside its
          panes.

          It used to be `overflow-y-auto` here, which forced split views to
          guess their own height with `max-h-[calc(100vh - 18rem)]`. That
          arithmetic was wrong twice over: `18rem` was a guess at the chrome
          above the pane, and subtracting from `100vh` double-counts this
          element's own padding. Measured at 1080px tall it left 183px of dead
          space below both panes.

          `min-h-0` is load-bearing: without it a flex child refuses to shrink
          below its content and the inner `overflow-y-auto` never engages. */}
      <main className="flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col px-4 rail:px-6 py-5">
        {/* TASK-1966 — above the outlet so it is on every view. Renders nothing
            unless a recording is live. */}
        <RecordingIndicator />
        <AdapterBanner required={ALL_REQUIRED_ROUTES} />
        <Outlet context={view} />
      </main>

      {/* TASK-3593 — a task or conversation over any screen, opened by the
          `panel` query param. A sibling of <main>, not a route, so the list
          the reader came from stays mounted beside it. */}
      <DetailPanel />
    </div>
    </RecorderProvider>
  );
}
