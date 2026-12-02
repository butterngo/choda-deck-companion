// TASK-3598 — a whole screen whose adapter routes are missing (system-design §7):
// the vendored adapter is older than this app. The screen's capability-gap
// state, neutral like CapabilityNote — nothing failed, the adapter is behind.

import { CapabilityNote } from "./CapabilityNote";

export function CapabilityGap({
  title,
  missing,
}: {
  title: string;
  missing: readonly string[];
}): React.JSX.Element {
  return (
    <div data-testid="capability-gap" className="flex flex-col gap-3 min-h-0">
      <h1 className="text-lg font-medium">{title}</h1>
      <CapabilityNote icon="ti-plug-off">
        This companion's adapter is older than the {title} screen — it has no{" "}
        {missing.map((id, i) => (
          <span key={id}>
            {i > 0 && ", "}
            <code className="font-mono">{id}</code>
          </span>
        ))}
        . Update the app to use it.
      </CapabilityNote>
    </div>
  );
}
