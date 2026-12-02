// TASK-3598 — which of a screen's required route ids the connected adapter does
// not serve (system-design §7). Pure, so the rule is tested without a network.
//
// `null` means the manifest is not known — an adapter older than TASK-3201's
// /healthz manifest, or one not read yet. Nothing known, nothing refused: the
// screen renders as it did before the manifest existed.
export function missingRoutes(
  required: readonly string[],
  served: readonly string[] | null | undefined,
): string[] {
  if (!served) return [];
  const have = new Set(served);
  return required.filter((id) => !have.has(id));
}
