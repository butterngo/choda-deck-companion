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
//
// TASK-3598 — the system-design §5 rail: Today, Decide, Runs, Capture, Meetings,
// then Settings (Secrets, Improve) at the bottom. Capture is a rail entry again,
// in that order, rather than a button in the Shell foot. Runs carries a badge of
// halted runs, the same loud, absent-at-zero form as Decide's.

import { NavLink } from "react-router-dom";

export interface NavCounts {
  /** TASK-2381 — automated inbox items waiting on Butter. */
  decide?: number;
  /** TASK-3598 — runs whose state is `halted`. */
  runs?: number;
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

function Badge({ testId, count }: { testId: string; count: number | undefined }): React.JSX.Element | null {
  if (count === undefined || count <= 0) return null;
  return (
    <span
      data-testid={testId}
      className="ml-auto rounded-full bg-red-600 px-1.5 text-[11px] font-medium tabular-nums text-white absolute right-0.5 top-0 rail:static rail:group-data-[collapsed=true]/shell:absolute rail:group-data-[collapsed=true]/shell:right-0.5 rail:group-data-[collapsed=true]/shell:top-0"
    >
      {count}
    </span>
  );
}

function Item({
  to,
  icon,
  label,
  title = label,
  testId,
  count,
}: {
  to: string;
  icon: string;
  label: string;
  /** The icon's tooltip, when it should say more than the label. */
  title?: string;
  testId?: string;
  count?: number;
}): React.JSX.Element {
  return (
    <NavLink to={to} className={itemClass} data-testid={testId}>
      <i className={`ti ${icon} text-zinc-400`} aria-hidden="true" title={title} />
      <span className="sr-only rail:not-sr-only rail:group-data-[collapsed=true]/shell:sr-only">{label}</span>
      {testId !== undefined && <Badge testId={`${testId}-badge`} count={count} />}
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
      className="flex-1 min-h-0 overflow-y-auto flex flex-col px-1.5 rail:px-2.5 rail:group-data-[collapsed=true]/shell:px-1.5 pb-2.5"
      aria-label="Sections">
      {/* TASK-2381 — first entry of the whole sidebar. What an
          automated source filed must be the most visible thing in the app;
          the badge is loud and absent at zero. */}
      <div className="mb-3.5 rail:group-data-[collapsed=true]/shell:mb-0 rail:group-data-[collapsed=true]/shell:mt-1.5">
        {/* TASK-2675 — Today is the landing page, so it heads the sidebar; the
            decide screen keeps its loud badge directly below it. */}
        <Item to="/today" icon="ti-calendar-check" label="Today" />
        <Item
          to="/decide"
          icon="ti-bell"
          label="Decide"
          title="Needs your decision"
          testId="nav-decide"
          count={counts.decide}
        />
        {/* TASK-2532 — right under the decide screen: the decide screen shows a
            loop's notices, this one shows what the run actually did. */}
        <Item to="/runs" icon="ti-player-play" label="Runs" testId="nav-runs" count={counts.runs} />
        {/* TASK-3598 — back in the rail, between Runs and Meetings. */}
        <Item to="/capture" icon="ti-camera" label="Capture" />
        {/* TASK-3593 — was the Meeting tab of Capture. */}
        <Item to="/meetings" icon="ti-microphone" label="Meetings" />
      </div>

      {/* TASK-3598 — Settings sits at the bottom of the rail; `mt-auto` in the
          nav's flex column pushes it down when there is room. */}
      <div className="mt-auto pt-1.5">
        <GroupLabel>Settings</GroupLabel>
        <Item to="/settings/secrets" icon="ti-key" label="Secrets" />
        {/* TASK-3593 — was a tab on each workspace page; now one screen with a
            workspace picker. */}
        <Item to="/settings/improve" icon="ti-trending-up" label="Improve" />
      </div>
    </nav>
  );
}
