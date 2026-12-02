// TASK-1595 — the grouped sidebar that replaces the eight flat tabs from
// TASK-858. Presentational: it takes counts as props and reads only the current
// route (via NavLink), so tests drive it directly without mocking data hooks.
//
// Structure follows the design note §4. Capture deliberately stopped being a
// tab, because it is an action rather than a place: it lives in the Shell foot.
//
// TASK-3593 — the cut: Projects, Conversations, Assistant, the Knowledge section,
// Graph, Sync and Search are gone with their screens. Meetings got its own entry
// (it was a Capture tab) and Secrets and Improve sit under Settings. The new rail
// (system-design §5) is a later task; this only removes and re-points entries.

import { NavLink } from "react-router-dom";

export interface NavCounts {
  /** TASK-2381 — automated inbox items waiting on Butter. */
  decide?: number;
}

function itemClass({ isActive }: { isActive: boolean }): string {
  return [
    "relative flex items-center gap-2.5 w-full px-2 py-1.5 rounded-md text-sm text-left",
    "justify-center rail:justify-start rail:group-data-[collapsed=true]/shell:justify-center",
    isActive
      ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-medium"
      : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50",
  ].join(" ");
}

function Item({
  to,
  icon,
  label,
}: {
  to: string;
  icon: string;
  label: string;
}): React.JSX.Element {
  return (
    <NavLink to={to} className={itemClass}>
      <i className={`ti ${icon} text-zinc-400`} aria-hidden="true" title={label} />
      <span className="sr-only rail:not-sr-only rail:group-data-[collapsed=true]/shell:sr-only">{label}</span>
    </NavLink>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wide text-zinc-400 hidden rail:block rail:group-data-[collapsed=true]/shell:hidden">
      {children}
    </div>
  );
}

export function SidebarNav({ counts = {} }: { counts?: NavCounts }): React.JSX.Element {
  return (
    <nav id="sidebar-nav"
      className="flex-1 min-h-0 overflow-y-auto px-1.5 rail:px-2.5 rail:group-data-[collapsed=true]/shell:px-1.5 pb-2.5"
      aria-label="Sections">
      {/* TASK-2381 — first entry of the whole sidebar. What an
          automated source filed must be the most visible thing in the app;
          the badge is loud and absent at zero. */}
      <div className="mb-3.5 rail:group-data-[collapsed=true]/shell:mb-0 rail:group-data-[collapsed=true]/shell:mt-1.5">
        {/* TASK-2675 — Today is the landing page, so it heads the sidebar; the
            decide screen keeps its loud badge directly below it. */}
        <Item to="/today" icon="ti-calendar-check" label="Today" />
        <NavLink to="/decide" className={itemClass} data-testid="nav-decide">
          <i className="ti ti-bell text-zinc-400" aria-hidden="true" title="Needs your decision" />
          <span className="sr-only rail:not-sr-only rail:group-data-[collapsed=true]/shell:sr-only">Needs your decision</span>
          {counts.decide !== undefined && counts.decide > 0 && (
            <span
              data-testid="nav-decide-badge"
              className="ml-auto rounded-full bg-red-600 px-1.5 text-[11px] font-medium tabular-nums text-white rail:group-data-[collapsed=true]/shell:absolute rail:group-data-[collapsed=true]/shell:right-0.5 rail:group-data-[collapsed=true]/shell:top-0"
            >
              {counts.decide}
            </span>
          )}
        </NavLink>
        {/* TASK-2532 — right under the decide screen: the decide screen shows a
            loop's notices, this one shows what the run actually did. */}
        <Item to="/runs" icon="ti-player-play" label="Runs" />
        {/* TASK-3593 — was the Meeting tab of Capture. */}
        <Item to="/meetings" icon="ti-microphone" label="Meetings" />
      </div>

      <div className="rail:group-data-[collapsed=true]/shell:mt-1.5">
        <GroupLabel>Settings</GroupLabel>
        <Item to="/settings/secrets" icon="ti-key" label="Secrets" />
        {/* TASK-3593 — was a tab on each workspace page; now one screen with a
            workspace picker. */}
        <Item to="/settings/improve" icon="ti-trending-up" label="Improve" />
      </div>
    </nav>
  );
}
