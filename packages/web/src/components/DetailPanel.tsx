// TASK-3593 — a task or a conversation, read from ANY screen in a right-hand
// panel. Mounted once by the Shell and driven by the `panel` query param (see
// lib/panel.ts); it replaces the `/tasks/:id` and `/conversations` screens.
//
// Why a panel and not a page: a task is almost always opened FROM something —
// a Runs card, a Today focus row, a Decide item — and a page threw that list
// away. The list stays mounted behind the panel, so closing it returns the
// reader to exactly where they were, scroll and expansions included.
//
// Three states besides the content, like every screen: loading, empty (a
// `panel` value that names nothing), failed (the API answered and this read
// failed — a deleted id is the common case).

import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { ReactNode } from "react";
import { useTask } from "../hooks/use-task";
import { useConversation } from "../hooks/use-conversations";
import { PANEL_PARAM, panelSearch, parsePanel, type PanelTarget } from "../lib/panel";
import { TaskDetailPanel } from "./TaskDetailPanel";
import { AcGrader } from "./AcGrader";
import { ConversationDetail } from "./ConversationDetail";
import { ErrorState } from "./state/ErrorState";
import { EmptyState } from "./state/EmptyState";
import { Skeleton } from "./state/Skeleton";

/** A link that opens `target` in the panel, on the screen the reader is on. */
export function PanelLink({
  target,
  className,
  children,
  testId,
}: {
  target: PanelTarget;
  className?: string;
  children: ReactNode;
  testId?: string;
}): React.JSX.Element {
  const location = useLocation();
  return (
    <Link
      to={{ pathname: location.pathname, search: panelSearch(location.search, target) }}
      className={className}
      data-testid={testId}
    >
      {children}
    </Link>
  );
}

/** For a click handler that is not a link (RunFlow's SVG boxes). */
export function useOpenPanel(): (target: PanelTarget) => void {
  const location = useLocation();
  const navigate = useNavigate();
  return (target) => {
    void navigate({ pathname: location.pathname, search: panelSearch(location.search, target) });
  };
}

function TaskBody({ id }: { id: string }): React.JSX.Element {
  const { task, isLoading, isError } = useTask(id);
  if (isError) {
    return <ErrorState variant="failed" subject={`task ${id}`} description="It may have been deleted." />;
  }
  if (isLoading || task === null) return <Skeleton shape="list" label="Loading task…" />;
  // AcGrader came with the task from the removed task page: grading is a
  // button that spends money, never a consequence of opening the panel.
  return (
    <div className="flex flex-col gap-4">
      <TaskDetailPanel task={task} />
      <AcGrader taskId={task.id} />
    </div>
  );
}

function ConversationBody({ id }: { id: string }): React.JSX.Element {
  const { detail, isLoading, isError, refetch } = useConversation(id);
  if (isError) {
    return <ErrorState variant="failed" subject={id} description="It may have been deleted." />;
  }
  if (isLoading || !detail) return <Skeleton shape="text" label="Loading thread…" />;
  return <ConversationDetail detail={detail} onChanged={refetch} />;
}

export function DetailPanel(): React.JSX.Element | null {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const raw = params.get(PANEL_PARAM);
  if (raw === null) return null;

  const target = parsePanel(raw);
  const close = (): void => {
    void navigate({ pathname: location.pathname, search: panelSearch(location.search, null) });
  };

  return (
    <aside
      data-testid="detail-panel"
      aria-label="detail panel"
      className="fixed inset-0 z-30 lg:static lg:inset-auto lg:z-auto lg:w-[440px] flex-none flex flex-col min-h-0 bg-white dark:bg-zinc-900 border-l border-zinc-200 dark:border-zinc-800"
    >
      <div className="flex-none flex items-center gap-2 px-4 pt-4 pb-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">
          {target?.kind === "conversation" ? "Conversation" : target?.kind === "task" ? "Task" : "Detail"}
        </span>
        <button
          type="button"
          onClick={close}
          aria-label="Close panel"
          title="Close panel"
          className="ml-auto flex-none p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <i className="ti ti-x" aria-hidden="true" />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-6">
        {target === null ? (
          <EmptyState
            icon="ti-layout-sidebar-right"
            title="Nothing to show"
            description={`"${raw}" does not name a task or a conversation.`}
          />
        ) : target.kind === "task" ? (
          <TaskBody key={target.id} id={target.id} />
        ) : (
          <ConversationBody key={target.id} id={target.id} />
        )}
      </div>
    </aside>
  );
}
