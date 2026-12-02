// TASK-1159 — hash routing over the shell. Tabs deep-link so a screen survives
// a refresh.
//
// TASK-3593 — the cut (system-design §5): seven screens. Today is the default
// and where any unknown path lands. A task or a conversation is no longer a
// route: DetailPanel, mounted by the Shell, opens it over the current screen
// from `?panel=task:<id>` / `?panel=conversation:<id>`.

import { Navigate, type RouteObject } from "react-router-dom";
import { Shell } from "./layouts/Shell";
import { CaptureView } from "./views/CaptureView";
import { DecideView } from "./views/DecideView";
import { TodayView } from "./views/TodayView";
import { RunsView } from "./views/RunsView";
import { MeetingsView } from "./views/MeetingsView";
import { LandingRedirect } from "./views/LandingRedirect";
import { SecretsView } from "./views/SecretsView";
import { ImproveView } from "./views/ImproveView";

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
      { path: "today", element: <TodayView /> },
      { path: "decide", element: <DecideView /> },
      // TASK-2532 — what each loop run finished, tested and left for Butter.
      { path: "runs", element: <RunsView /> },
      { path: "capture", element: <CaptureView /> },
      // TASK-3593 — was the Meeting tab of Capture.
      { path: "meetings", element: <MeetingsView /> },
      // Quick copy / view of each workspace's sensitive_information/ files.
      { path: "settings/secrets", element: <SecretsView /> },
      // TASK-3593 — was a tab on the (removed) workspace page.
      { path: "settings/improve", element: <ImproveView /> },
      { path: "*", element: <Navigate to="/today" replace /> },
    ],
  },
];
