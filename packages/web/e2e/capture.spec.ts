import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { mockAdapter } from "./adapter-mock.ts";
import { capture, checkFixtures, parseDenyList, resolveOutDir, VIEWPORT, type ShotMeta } from "./capture/capture.ts";
import { DEMO_FIXTURES } from "./capture/demo-fixtures.ts";

// TASK-3774 — the proof capture (e2e/capture/) over the demo adapter. Output
// goes to a temp root injected in place of <USERPROFILE>\Pictures\Mavue\proof.

const RUNS_SELECTOR = '[data-testid="run-TASK-101"]';
const MISSING_SELECTOR = '[data-testid="zz-no-such-element"]';
// A synthetic deny-list: never a real name.
const DENY = ["zz-forbidden-org-project"];

let root: string;
test.beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "proof-"));
});
test.afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});
test.setTimeout(180_000);

/** PNG size from the IHDR chunk: width and height are bytes 16..23, big-endian. */
function pngSize(file: string): { width: number; height: number } {
  const buf = readFileSync(file);
  expect(buf.subarray(1, 4).toString("ascii")).toBe("PNG");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function expectGone(pids: number[]): Promise<void> {
  expect(pids.length).toBeGreaterThan(0);
  // Process exit is reported a beat after close resolves on Windows.
  await expect.poll(() => pids.filter(alive), { timeout: 10_000 }).toEqual([]);
}

test("AC-1: a #/runs shot is written as a 2560x1600 PNG", async () => {
  const out = path.join(root, "video-a");
  await capture({ shots: [{ name: "runs", route: "#/runs", selector: RUNS_SELECTOR }], outDir: out, outRoot: root });
  expect(pngSize(path.join(out, "runs.png"))).toEqual({ width: 2560, height: 1600 });
});

test("AC-2: the json region equals boundingBox()/viewport within 1 px", async ({ browser }) => {
  const out = path.join(root, "video-b");
  await capture({ shots: [{ name: "runs", route: "#/runs", selector: RUNS_SELECTOR }], outDir: out, outRoot: root });
  const meta = JSON.parse(readFileSync(path.join(out, "runs.json"), "utf8")) as ShotMeta;
  expect(meta.width).toBe(2560);
  expect(meta.height).toBe(1600);

  // Measured again here, in a page of our own, so the test does not trust the script's arithmetic.
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await mockAdapter(page, DEMO_FIXTURES);
  await page.goto("/#/runs");
  const el = page.locator(RUNS_SELECTOR).first();
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  await context.close();
  expect(box).not.toBeNull();
  if (!box) return;

  const { width: vw, height: vh } = VIEWPORT;
  expect(Math.abs(meta.region.x * vw - box.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(meta.region.y * vh - box.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(meta.region.w * vw - box.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(meta.region.h * vh - box.height)).toBeLessThanOrEqual(1);
  expect(meta.rect).toEqual({ x: box.x, y: box.y, w: box.width, h: box.height });
});

test("AC-3: a selector that matches nothing rejects, naming the selector", async () => {
  await expect(
    capture({ shots: [{ name: "nope", route: "#/runs", selector: MISSING_SELECTOR }], outDir: path.join(root, "v"), outRoot: root }),
  ).rejects.toThrow(MISSING_SELECTOR);
});

test("AC-3: the CLI exits non-zero and prints the selector", async () => {
  const shots = path.join(root, "shots.json");
  writeFileSync(shots, JSON.stringify([{ name: "nope", route: "#/runs", selector: MISSING_SELECTOR }]));
  const cli = fileURLToPath(new URL("./capture/cli.ts", import.meta.url));
  const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      [cli, "capture", "--shots", shots, "--out", path.join(root, "v")],
      { env: { ...process.env, CAPTURE_TEST_OUT_ROOT: root } },
      (err, _stdout, stderr) => resolve({ code: err ? (err as { code?: number }).code ?? 1 : 0, stderr }),
    );
  });
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain(MISSING_SELECTOR);
});

test("AC-4: the fixture check fails on a deny-listed name and passes on the demo fixtures", () => {
  expect(checkFixtures(DENY)).toEqual([]);
  const tainted = { ...DEMO_FIXTURES, "/runs": { runs: [{ project: { name: "ZZ-Forbidden-Org-Project" } }] } };
  expect(checkFixtures(DENY, { fixtures: tainted })).toEqual([{ entry: 1, where: "demo fixtures" }]);
  expect(parseDenyList("# comment\n\n  zz-forbidden-org-project \r\n")).toEqual(DENY);
});

test("AC-6: the check matches whole words only and can be scoped to given files", () => {
  const tainted = (name: string) => ({ ...DEMO_FIXTURES, "/runs": { runs: [{ project: { name } }] } });
  // Inside a longer word: not a hit. Bounded by punctuation or a hyphen: a hit.
  expect(checkFixtures(DENY, { fixtures: tainted("xzz-forbidden-org-projects") })).toEqual([]);
  expect(checkFixtures(DENY, { fixtures: tainted("(zz-forbidden-org-project)") })).toHaveLength(1);
  expect(checkFixtures(DENY, { fixtures: tainted("zz-forbidden-org-project-api") })).toHaveLength(1);
  // Scoped mode reads only the named files.
  expect(checkFixtures(["choda-deck-companion"], { files: ["packages/web/e2e/capture/capture.ts"] })).toEqual([]);
  expect(checkFixtures(["choda-deck-companion"], { files: ["package.json"] })).toEqual([{ entry: 1, where: "package.json" }]);
  expect(() => checkFixtures(DENY, { files: ["no/such/file.ts"] })).toThrow("not found");
});

test("AC-4/AC-6: the repo-wide check scans git-tracked files", () => {
  expect(checkFixtures([`zz-${randomUUID()}`], { repo: true })).toEqual([]);
  // The package's own name is in tracked files, so it must be found there.
  const hits = checkFixtures(["choda-deck-companion"], { repo: true });
  expect(hits.some((h) => h.where === "package.json")).toBe(true);
});

test("AC-5: the browser is gone after a passing run", async () => {
  const pids: number[] = [];
  await capture({
    shots: [{ name: "runs", route: "#/runs", selector: RUNS_SELECTOR }],
    outDir: path.join(root, "v"),
    outRoot: root,
    onProcess: (_kind, pid) => pids.push(pid),
  });
  await expectGone(pids);
});

test("AC-5: the browser and the server it started are gone after a failing run", async () => {
  const started: { kind: string; pid: number }[] = [];
  await expect(
    capture({
      shots: [{ name: "nope", route: "#/runs", selector: MISSING_SELECTOR }],
      outDir: path.join(root, "v"),
      outRoot: root,
      // A port nothing listens on, so the script starts (and must stop) its own vite.
      baseURL: "http://localhost:5179",
      onProcess: (kind, pid) => started.push({ kind, pid }),
    }),
  ).rejects.toThrow(MISSING_SELECTOR);
  expect(started.map((s) => s.kind).sort()).toEqual(["browser", "server"]);
  await expectGone(started.map((s) => s.pid));
});

test("the output folder must be a <video> folder under the proof root", () => {
  expect(resolveOutDir(path.join(root, "my-video"), root)).toBe(path.join(root, "my-video"));
  expect(() => resolveOutDir(root, root)).toThrow("must be under");
  expect(() => resolveOutDir(path.join(root, "..", "elsewhere"), root)).toThrow("must be under");
  expect(() => resolveOutDir(path.join(tmpdir(), "x"))).toThrow("must be under");
});
