import { expect, test, type Page } from "@playwright/test";
import { mockAdapter } from "./adapter-mock";

// TASK-3599 — the flow the improve loop measures (`flow:decide-approve`): open
// Decide, approve a pending item, and it leaves the list. Replaces
// search-to-task, whose pages the companion no longer has.
//
// Two modes:
// - default: the adapter is mocked (like every other spec), with a pending list
//   that drops the item once it is converted. This is what the daily measure run
//   uses, so it never turns a real inbox item into a task.
// - CHODA_E2E_LIVE=1: no mock — the dev server's /api proxy reaches a real
//   adapter. Seed a pending item whose first line starts with `zz_test_` first,
//   e.g. `[improve:<ws>] zz_test_decide-approve` (pending = tagged [improve:<ws>],
//   [improve-note:<ws>] or [activity-digest]), in a SCRATCH data dir: approving
//   it creates a task.

const LIVE = process.env.CHODA_E2E_LIVE === "1";

const ITEM = {
  id: "INBOX-4242",
  source: "improve",
  workspaceId: "choda-deck-companion",
  title: "zz_test_decide-approve Show the task count in the tab label",
  content: "[improve:choda-deck-companion] zz_test_decide-approve Show the task count in the tab label",
  createdAt: "2026-12-02T09:00:00Z",
};

/** The mocked adapter: a pending list that the convert call empties. */
async function mockPending(page: Page): Promise<void> {
  let pending = [ITEM];
  await mockAdapter(page, { "/attention": { sessions: [] } });
  // Registered after mockAdapter, so these win for their paths.
  await page.route("**/api/inbox/pending", (route) => route.fulfill({ json: { items: pending } }));
  await page.route(`**/api/inbox/${ITEM.id}/convert`, (route) => {
    pending = [];
    return route.fulfill({ json: { inboxId: ITEM.id, taskId: "TASK-4243" } });
  });
}

test("open Decide, approve an item, it leaves the list", async ({ page }) => {
  if (!LIVE) await mockPending(page);

  const started = Date.now();
  let steps = 0;

  await page.goto("/#/decide");
  steps++;
  await expect(page.getByRole("heading", { name: "Needs your decision" })).toBeVisible();

  const row = page.locator('[data-testid^="decide-item-"]').filter({ hasText: "zz_test_" }).first();
  await expect(row, "no pending zz_test_ item — seed one first (see the header)").toBeVisible();
  const id = ((await row.getAttribute("data-testid")) ?? "").replace("decide-item-", "");

  await page.getByTestId(`decide-convert-${id}`).click();
  steps++;
  await expect(page.getByTestId(`decide-item-${id}`)).toHaveCount(0);

  test.info().annotations.push(
    { type: "duration-ms", description: String(Date.now() - started) },
    { type: "steps", description: String(steps) },
  );
});
