// TASK-3598 — the named banner of system-design §7: the connected adapter lacks
// route ids this app calls. Something to act on (update the app), so it sits over
// the content, unlike health, which is ambient and lives in the sidebar foot.
// Renders nothing when every id is served or the manifest is unknown.

import { useMissingRoutes } from "../hooks/use-adapter-manifest";

export function AdapterBanner({ required }: { required: readonly string[] }): React.JSX.Element | null {
  const missing = useMissingRoutes(required);
  if (missing.length === 0) return null;
  return (
    <div
      role="alert"
      data-testid="adapter-banner"
      className="flex-none mb-3 flex items-start gap-2 rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-sm text-amber-800 dark:text-amber-200 break-words"
    >
      <i className="ti ti-alert-triangle mt-0.5 flex-none" aria-hidden="true" />
      <span className="min-w-0">adapter is older than this app: missing {missing.join(", ")}</span>
    </div>
  );
}
