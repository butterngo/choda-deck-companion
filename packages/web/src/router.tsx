// TASK-1159 — hash routing over the shell. Tabs deep-link so a screen survives
// a refresh.
//
// TASK-3593 — the cut (system-design §5): seven screens. Today is the default
// and where any unknown path lands. A task or a conversation is no longer a
// route: DetailPanel, mounted by the Shell, opens it over the current screen
// from `?panel=task:<id>` / `?panel=conversation:<id>`.

import { Navigate, type RouteObject } from "react-router-dom";
import { Shell } from "./layouts/Shell";
import { CaptureView } from "./features/capture/CaptureView";
import { DecideView } from "./features/decide/DecideView";
import { TodayView } from "./features/today/TodayView";
import { RunsView } from "./features/runs/RunsView";
import { MeetingsView } from "./features/meetings/MeetingsView";
import { LandingRedirect } from "./layouts/LandingRedirect";
import { SecretsView } from "./features/secrets/SecretsView";
import { ImproveView } from "./features/improve/ImproveView";
import { RouteGate } from "./shared/components/RouteGate";
import { FEATURE_ROUTES } from "./feature-routes";

// TASK-3598 — each screen behind its own route ids (system-design §7): an
// adapter whose /healthz manifest lacks one renders that screen's
// capability-gap state while the others work normally.
function gated(
  feature: keyof typeof FEATURE_ROUTES,
  title: string,
  view: React.JSX.Element,
): React.JSX.Element {
  return (
    <RouteGate title={title} routes={FEATURE_ROUTES[feature]}>
      {view}
    </RouteGate>
  );
}

// Exported so a test can mount the REAL route table in a memory router — the
// only way to prove a path is not swallowed by the catch-all below. The hash
// router itself is built in App.tsx: building it here, at import, made every
// test that imports the table carry a live router listening to the hash.
export const routes: RouteObject[] = [
  {
    path: "/",
    element: <Shell />,
    children: [
      { index: true, element: <LandingRedirect /> },
      { path: "today", element: gated("today", "Today", <TodayView />) },
      { path: "decide", element: gated("decide", "Needs your decision", <DecideView />) },
      // TASK-2532 — what each loop run finished, tested and left for Butter.
      { path: "runs", element: gated("runs", "Runs", <RunsView />) },
      { path: "capture", element: gated("capture", "Capture", <CaptureView />) },
      // TASK-3593 — was the Meeting tab of Capture.
      { path: "meetings", element: gated("meetings", "Meetings", <MeetingsView />) },
      // Quick copy / view of each workspace's sensitive_information/ files.
      { path: "settings/secrets", element: gated("secrets", "Secrets", <SecretsView />) },
      // TASK-3593 — was a tab on the (removed) workspace page.
      { path: "settings/improve", element: gated("improve", "Improve", <ImproveView />) },
      { path: "*", element: <Navigate to="/today" replace /> },
    ],
  },
];
