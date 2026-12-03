// TASK-3593 — the two ways to open DetailPanel on the screen the reader is on.
// Its own file so CaptureMarkdown can link ids without importing DetailPanel,
// which imports CaptureMarkdown back through ConversationDetail.

import { Link, useLocation, useNavigate } from "react-router-dom";
import type { ReactNode } from "react";
import { panelSearch, type PanelTarget } from "../lib/panel";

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
