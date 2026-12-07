import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserServer } from "@playwright/test";
import { mockAdapter, type Fixtures } from "../adapter-mock.ts";
import { DEMO_FIXTURES } from "./demo-fixtures.ts";

// TASK-3774 — proof capture: screenshots of the companion over the DEMO
// adapter, each with the rect of one element, so Mavue can zoom into exactly
// that element of a frame. Runs headless against the vite dev server (started
// here when none answers, and stopped again).

export const VIEWPORT = { width: 1280, height: 800 } as const;
export const SCALE = 2;

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_BASE_URL = "http://localhost:5173";
const SELECTOR_TIMEOUT_MS = 5_000;
const APP_TIMEOUT_MS = 90_000;

export interface Shot {
  name: string;
  /** A hash route, e.g. "#/runs". */
  route: string;
  selector: string;
}

export interface ShotMeta {
  width: number;
  height: number;
  /** CSS px of the element at the 1280x800 viewport. */
  rect: { x: number; y: number; w: number; h: number };
  /** rect divided by the viewport, 0..1 while the element is on screen. */
  region: { x: number; y: number; w: number; h: number };
}

export interface CaptureOptions {
  shots: Shot[];
  outDir: string;
  /** Where real output may go; tests point it at a temp dir. */
  outRoot?: string;
  baseURL?: string;
  fixtures?: Fixtures;
  /** Called with the pid of each process this run starts, so a test can prove it is gone. */
  onProcess?: (kind: "browser" | "server", pid: number) => void;
}

/** <USERPROFILE>\Pictures\Mavue\proof — the only place real proof frames go. */
export function proofRoot(): string {
  return path.join(process.env.USERPROFILE ?? homedir(), "Pictures", "Mavue", "proof");
}

/** The output folder, or an error when it is not a <video> folder under the root. */
export function resolveOutDir(outDir: string, outRoot = proofRoot()): string {
  const root = path.resolve(outRoot);
  const dir = path.resolve(outDir);
  const rel = path.relative(root, dir);
  // Must be strictly inside: the root itself would mix every video's frames.
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`output folder must be under ${root}\\<video>\\, got ${dir}`);
  }
  return dir;
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function validateShots(shots: Shot[]): void {
  if (!Array.isArray(shots) || shots.length === 0) throw new Error("no shots given");
  for (const s of shots) {
    if (!s || typeof s.name !== "string" || typeof s.route !== "string" || typeof s.selector !== "string") {
      throw new Error(`a shot needs name, route and selector: ${JSON.stringify(s)}`);
    }
    // The name becomes a file name; refuse anything that could leave the folder.
    if (!SAFE_NAME.test(s.name)) throw new Error(`bad shot name "${s.name}"`);
  }
}

async function answers(url: string, ms = 1_500): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Start vite on the base URL's port, unless something already answers there. */
async function ensureServer(baseURL: string, onProcess: CaptureOptions["onProcess"]): Promise<ChildProcess | null> {
  // A dev server still compiling its first page can take seconds to answer.
  if (await answers(baseURL, 15_000)) return null;
  const port = new URL(baseURL).port || "80";
  // vite's own bin under node, not pnpm: one process, so killing it leaves nothing.
  const vite = path.join(WEB_ROOT, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(process.execPath, [vite, "--port", port, "--strictPort"], {
    cwd: WEB_ROOT,
    stdio: "ignore",
    windowsHide: true,
  });
  if (child.pid !== undefined) onProcess?.("server", child.pid);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      // --strictPort: the port was taken, by a server that came up meanwhile; use that one.
      if (await answers(baseURL, 15_000)) return null;
      throw new Error(`vite exited with ${child.exitCode} before ${baseURL} answered`);
    }
    if (await answers(baseURL)) return child;
    await new Promise((r) => setTimeout(r, 300));
  }
  stopServer(child);
  throw new Error(`vite did not answer on ${baseURL} within 60 s`);
}

function stopServer(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === "win32") {
    // /T: vite may have spawned esbuild; take the whole tree.
    try {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      child.kill();
    }
  } else {
    child.kill("SIGTERM");
  }
}

/** Capture every shot; rejects (naming the selector) on the first element it cannot find. */
export async function capture(opts: CaptureOptions): Promise<ShotMeta[]> {
  validateShots(opts.shots);
  const outDir = resolveOutDir(opts.outDir, opts.outRoot);
  const baseURL = opts.baseURL ?? DEFAULT_BASE_URL;

  let server: ChildProcess | null = null;
  let chrome: BrowserServer | null = null;
  let browser: Browser | null = null;
  try {
    server = await ensureServer(baseURL, opts.onProcess);
    // launchServer, not launch: only a BrowserServer exposes the process, and
    // its pid is what lets a test prove the browser is gone afterwards.
    chrome = await chromium.launchServer({ headless: true });
    const pid = chrome.process().pid;
    if (pid !== undefined) opts.onProcess?.("browser", pid);
    browser = await chromium.connect(chrome.wsEndpoint());

    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: SCALE,
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await mockAdapter(page, opts.fixtures ?? DEMO_FIXTURES);
    mkdirSync(outDir, { recursive: true });

    const metas: ShotMeta[] = [];
    for (const shot of opts.shots) {
      const route = shot.route.startsWith("#") ? shot.route : `#${shot.route}`;
      // A cold vite server optimizes deps on the first visit, so the page load
      // gets a long timeout; only the selector itself is held to a short one.
      await page.goto(`${baseURL}/${route}`, { waitUntil: "domcontentloaded", timeout: APP_TIMEOUT_MS });
      await page.locator("#root > *").first().waitFor({ timeout: APP_TIMEOUT_MS });
      const el = page.locator(shot.selector).first();
      try {
        await el.waitFor({ state: "visible", timeout: SELECTOR_TIMEOUT_MS });
        await el.scrollIntoViewIfNeeded();
      } catch {
        throw new Error(`selector not found on ${route}: ${shot.selector}`);
      }
      await page.evaluate(() => document.fonts.ready);
      const box = await el.boundingBox();
      if (!box) throw new Error(`selector has no bounding box on ${route}: ${shot.selector}`);

      await page.screenshot({ path: path.join(outDir, `${shot.name}.png`), animations: "disabled", caret: "hide" });
      const meta: ShotMeta = {
        width: VIEWPORT.width * SCALE,
        height: VIEWPORT.height * SCALE,
        rect: { x: box.x, y: box.y, w: box.width, h: box.height },
        region: {
          x: box.x / VIEWPORT.width,
          y: box.y / VIEWPORT.height,
          w: box.width / VIEWPORT.width,
          h: box.height / VIEWPORT.height,
        },
      };
      writeFileSync(path.join(outDir, `${shot.name}.json`), JSON.stringify(meta, null, 2) + "\n");
      metas.push(meta);
    }
    return metas;
  } finally {
    // Pass or fail, nothing this run started outlives it.
    await browser?.close().catch(() => undefined);
    await chrome?.close().catch(() => chrome?.kill());
    if (server) stopServer(server);
  }
}

// --- fixture check ---------------------------------------------------------

export interface DenyHit {
  /** 1-based line of the deny-list, not the name: the name stays out of logs. */
  entry: number;
  where: string;
}

/** One name per line; blank lines and # comments skipped. */
export function parseDenyList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
}

/**
 * Whole-word, case-insensitive: a name counts only when no letter, digit or
 * underscore touches either end (grep -w semantics), so a short id inside a
 * longer word is not a hit.
 */
function wholeWord(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, "i");
}

function scan(text: string, deny: string[], where: string, hits: DenyHit[]): void {
  deny.forEach((name, i) => {
    if (wholeWord(name).test(text)) hits.push({ entry: i + 1, where });
  });
}

function scanFile(root: string, f: string, names: string[], hits: DenyHit[]): void {
  let buf: Buffer;
  try {
    buf = readFileSync(path.resolve(root, f));
  } catch {
    return; // tracked but deleted in the working tree
  }
  if (buf.includes(0)) return; // binary
  scan(buf.toString("utf8"), names, f, hits);
}

/**
 * Deny-listed names (whole-word) found in the demo fixtures, plus either the
 * given files (scoped mode, relative to the repo root) or (repo mode) every
 * text file git tracks or would track (untracked, not ignored). Empty = clean.
 */
export function checkFixtures(
  deny: string[],
  opts: { fixtures?: Fixtures; repo?: boolean; files?: string[]; repoRoot?: string } = {},
): DenyHit[] {
  const names = deny.map((d) => d.trim()).filter((d) => d.length > 0);
  if (names.length === 0) throw new Error("deny-list is empty");
  const hits: DenyHit[] = [];
  scan(JSON.stringify(opts.fixtures ?? DEMO_FIXTURES), names, "demo fixtures", hits);
  if (opts.files) {
    const root = opts.repoRoot ?? execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: WEB_ROOT, encoding: "utf8" }).trim();
    for (const f of opts.files) {
      if (!existsSync(path.resolve(root, f))) throw new Error(`file to check not found: ${f}`);
      scanFile(root, f, names, hits);
    }
  }
  if (opts.repo) {
    const root = opts.repoRoot ?? execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: WEB_ROOT, encoding: "utf8" }).trim();
    const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
      .split("\0")
      .filter((f) => f.length > 0);
    for (const f of files) scanFile(root, f, names, hits);
  }
  return hits;
}
