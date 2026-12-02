import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, utimesSync } from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeEach, afterEach } from "vitest";

// TASK-3207 — vendor-adapter.mjs must refuse a bundle built from a dirty or
// newer-than-the-bundle src/, and stamp what it shipped into PROVENANCE.json.
// The script runs as a child process against a throwaway git checkout:
// CHODA_DECK_ROOT points it at the fixture, CHODA_VENDOR_DIR keeps its output
// out of this repo's real electron/vendor/, and --skip-deps skips the native
// deps + electron-rebuild the fixture has no node_modules for.

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "vendor-adapter.mjs");

let root;
let deck;
let vendor;

const git = (...args) => execFileSync("git", ["-C", deck, ...args], { encoding: "utf8" }).trim();

// Explicit mtimes: filesystem timestamp granularity would otherwise make
// "bundle newer than src" depend on how fast the test runs.
const setMtime = (file, secondsAgo) => {
  const t = new Date(Date.now() - secondsAgo * 1000);
  utimesSync(file, t, t);
};

const run = (...args) =>
  spawnSync(process.execPath, [script, "--skip-deps", ...args], {
    encoding: "utf8",
    env: { ...process.env, CHODA_DECK_ROOT: deck, CHODA_VENDOR_DIR: vendor },
  });

const provenance = () => JSON.parse(readFileSync(path.join(vendor, "PROVENANCE.json"), "utf8"));

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "vendor-adapter-"));
  deck = path.join(root, "choda-deck");
  vendor = path.join(root, "vendor");
  mkdirSync(path.join(deck, "src", "nested"), { recursive: true });
  mkdirSync(path.join(deck, "dist"));
  writeFileSync(path.join(deck, "src", "a.ts"), "export const a = 1\n");
  writeFileSync(path.join(deck, "src", "nested", "b.ts"), "export const b = 1\n");
  execFileSync("git", ["init", "-q", "-b", "fixture-branch", deck]);
  git("config", "core.autocrlf", "false");
  git("-c", "user.name=t", "-c", "user.email=t@t", "add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
  setMtime(path.join(deck, "src", "a.ts"), 60);
  setMtime(path.join(deck, "src", "nested", "b.ts"), 60);
  writeFileSync(path.join(deck, "dist", "companion-server.cjs"), "module.exports = 1\n");
  setMtime(path.join(deck, "dist", "companion-server.cjs"), 30);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("vendor-adapter guards (TASK-3207)", () => {
  // Control for the two refusals below: the same fixture, clean and freshly
  // built, vendors — so a refusal is caused by the fault, not the fixture.
  it("vendors a clean, fresh build and stamps PROVENANCE.json with the sibling's HEAD", () => {
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    const p = provenance();
    expect(p.head).toBe(git("rev-parse", "--short", "HEAD"));
    expect(p.branch).toBe("fixture-branch");
    const bundle = readFileSync(path.join(vendor, "companion-server.cjs"));
    expect(p.bundleSha256).toBe(createHash("sha256").update(bundle).digest("hex"));
    expect(new Date(p.builtAt).getTime()).toBeLessThan(Date.now() - 25_000);
    expect(p.allowDirty).toBeUndefined();
  });

  it("refuses a dirty src/ and names the remedy", () => {
    writeFileSync(path.join(deck, "src", "a.ts"), "export const a = 2\n");
    setMtime(path.join(deck, "src", "a.ts"), 60); // still older than the bundle: only dirty
    const r = run();
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("commit or stash");
    expect(existsSync(path.join(vendor, "companion-server.cjs"))).toBe(false);
  });

  it("--allow-dirty vendors the dirty tree and records allowDirty: true", () => {
    writeFileSync(path.join(deck, "src", "a.ts"), "export const a = 2\n");
    setMtime(path.join(deck, "src", "a.ts"), 60);
    const r = run("--allow-dirty");
    expect(r.status, r.stderr).toBe(0);
    expect(provenance().allowDirty).toBe(true);
  });

  it("refuses a bundle older than a touched src file (nested), even with --allow-dirty", () => {
    setMtime(path.join(deck, "src", "nested", "b.ts"), 0); // touched, content unchanged: clean but newer
    expect(git("status", "--porcelain", "src")).toBe("");
    for (const args of [[], ["--allow-dirty"]]) {
      const r = run(...args);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("build:companion");
    }
    expect(existsSync(path.join(vendor, "companion-server.cjs"))).toBe(false);
  });
});
