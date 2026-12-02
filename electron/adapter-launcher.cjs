// TASK-1437 — spawns the companion adapter (src/adapters/companion/, built to
// dist/companion-server.cjs in the sibling choda-deck repo) as a child process
// and resolves once it reports its bound port. Kept separate from main.cjs so
// the path-resolution/port-parsing logic is unit-testable without Electron.

const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");

// The adapter binds an OS-assigned ephemeral port when CHODA_COMPANION_PORT=0
// (see src/adapters/companion/index.ts) — this sidesteps any collision with a
// still-running legacy Task Scheduler instance (TASK-1437 gap sweep) without
// touching the adapter itself. It logs the real port to stderr on boot.
const LISTEN_LINE = /\[companion\] listening on http:\/\/127\.0\.0\.1:(\d+)/;
const BOOT_TIMEOUT_MS = 8000;

// TASK-1510 — the adapter checks whether its data dir actually holds a database and
// says so on stderr when it does not while another location does (choda-deck
// src/core/warn-empty-data-dir.ts). On a fresh install the packaged dataDir is an empty
// %APPDATA% profile, so without this the app opens looking like it lost everything.
//
// The launcher used to read stderr for the listen line ONLY and discard the rest, so the
// warning was emitted and thrown away. Captured here and handed back with the port; the
// caller decides what to do, because only the app can prompt.
const DATA_DIR_WARNING_LINE = /^\[choda-deck\] No database found in [\s\S]*?which is live\./m;

// Dev: the adapter's build output lives in the sibling `choda-deck` checkout.
// Packaged: electron-builder vendors a copy into extraResources (see
// scripts/vendor-adapter.mjs + package.json `build.extraResources`).
function resolveAdapterEntry({ isPackaged, resourcesPath, env = process.env } = {}) {
  if (env.CHODA_ADAPTER_ENTRY) return path.resolve(env.CHODA_ADAPTER_ENTRY);
  if (isPackaged) return path.join(resourcesPath, "adapter", "companion-server.cjs");
  return path.resolve(__dirname, "..", "..", "choda-deck", "dist", "companion-server.cjs");
}

// The vendored adapter's require('better-sqlite3') needs its native module
// resolvable, and TASK-1743's embedding library needs it under that exact
// name: the adapter reaches it through a real dynamic `import()`, and ESM
// resolution only looks in directories literally called `node_modules`. It
// ignores NODE_PATH entirely — NODE_PATH is a CommonJS-only mechanism.
//
// vendor-adapter.mjs still stages the tree as `deps` (electron-builder's
// extraResources matcher drops any nested `node_modules` segment from a SOURCE
// path); package.json maps that source onto a `adapter/node_modules`
// DESTINATION, which the matcher is happy with. So NODE_PATH below points at
// the destination name. It is strictly redundant — Node resolves a
// `node_modules` sibling of the entry unaided — but stays explicit. In dev the
// sibling choda-deck checkout has its own node_modules, so no override.
function resolveNodePath({ isPackaged, resourcesPath, env = process.env } = {}) {
  if (env.CHODA_ADAPTER_NODE_PATH) return path.resolve(env.CHODA_ADAPTER_NODE_PATH);
  if (isPackaged) return path.join(resourcesPath, "adapter", "node_modules");
  return undefined;
}

// TASK-1743 — where the adapter should load the embedding model from.
// Packaged: vendor-adapter.mjs ships the model files under
// <resources>/adapter/models in the `<modelId>/<file>` layout transformers.js'
// `env.localModelPath` expects, and the adapter is told to load from there and
// never touch the network. Dev: no override, so the sibling checkout keeps
// downloading + caching into its own node_modules exactly as before — the
// packaged app is the only context where an install directory would otherwise
// grow a 90 MB model cache on first search.
function resolveModelDir({ isPackaged, resourcesPath, env = process.env } = {}) {
  if (env.CHODA_EMBEDDING_MODEL_DIR) return path.resolve(env.CHODA_EMBEDDING_MODEL_DIR);
  if (isPackaged) return path.join(resourcesPath, "adapter", "models");
  return undefined;
}

// Dev: no override — the adapter falls back to its own `<cwd>/data` default,
// same as running it standalone today. Packaged: a per-app-install data dir
// under Electron's userData, so it survives updates and (per TASK-1438 AC-6)
// is never deleted by uninstall.
function resolveDataDir({ isPackaged, userDataPath, env = process.env } = {}) {
  if (env.CHODA_DATA_DIR) return path.resolve(env.CHODA_DATA_DIR);
  if (isPackaged) return path.join(userDataPath, "data");
  return undefined;
}

// Load persistent sync config from <dataDir>/sync-config.json and map it to the
// adapter's CHODA_* env, so Push/Pull work on ANY launch (Start menu, auto-start)
// without a special launcher or the single-instance-lock dance. Secrets are
// referenced by FILE path (usernameFile/passwordFile/clientSecretFile), never
// inlined. Missing/invalid file → {} (sync stays off, app works as before).
function loadSyncEnv(dataDir) {
  if (!dataDir) return {};
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(dataDir, "sync-config.json"), "utf8"));
  } catch {
    return {};
  }
  const map = {
    remoteUrl: "CHODA_PULL_REMOTE_URL",
    token: "CHODA_PULL_REMOTE_TOKEN",
    oidcIssuer: "CHODA_SYNC_OIDC_ISSUER",
    oidcClientId: "CHODA_SYNC_OIDC_CLIENT_ID",
    usernameFile: "CHODA_SYNC_OIDC_USERNAME_FILE",
    passwordFile: "CHODA_SYNC_OIDC_PASSWORD_FILE",
    clientSecretFile: "CHODA_SYNC_OIDC_CLIENT_SECRET_FILE",
  };
  const out = {};
  for (const [key, envName] of Object.entries(map)) {
    if (typeof cfg[key] === "string" && cfg[key].length > 0) out[envName] = cfg[key];
  }
  return out;
}

// TASK-1503 — the bridge token the /api proxy injects so token-gated adapter
// routes (POST /capture) are reachable from the web shell. Resolution order:
// an explicit CHODA_BRIDGE_TOKEN env (dev/electron:dev convenience) wins, else
// read <dataDir>/bridge-token.txt (the file the adapter itself persists, mode
// 600). Missing/unreadable → undefined: the proxy then forwards without the
// header and gated routes 401 as they do today — never a crash. The token stays
// in the main process; it is never handed to the renderer.
function resolveBridgeToken({ dataDir, env = process.env } = {}) {
  if (typeof env.CHODA_BRIDGE_TOKEN === "string" && env.CHODA_BRIDGE_TOKEN.length > 0) {
    return env.CHODA_BRIDGE_TOKEN;
  }
  if (!dataDir) return undefined;
  try {
    const token = fs.readFileSync(path.join(dataDir, "bridge-token.txt"), "utf8").trim();
    return token.length > 0 ? token : undefined;
  } catch {
    return undefined;
  }
}

// TASK-1590 — the adapter binds an EPHEMERAL port (see the port="0" default in
// spawnAdapter below), so its address is unknowable to anything outside this
// process. main.cjs used to only console.log it. That is why the Chrome
// extension still hardcodes 127.0.0.1:7338 and cannot reach the app's adapter,
// and why three browser-verification passes probed 7338, found nothing, and
// concluded the app was dead when it was serving fine on a high port.
//
// The file carries `pid` as well as `port` precisely so a reader can tell a
// LIVE adapter from a stale file left by a hard kill: a port number alone is
// indistinguishable from a port number that stopped being true. Written only
// after boot succeeds; cleared before boot and on clean quit.
const PORT_FILE_NAME = "companion-port.txt";

function portFilePath(dataDir) {
  return dataDir ? path.join(dataDir, PORT_FILE_NAME) : undefined;
}

function writePortFile({ dataDir, port, pid } = {}) {
  const file = portFilePath(dataDir);
  if (!file) return undefined;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ port, pid, startedAt: new Date().toISOString() }), "utf8");
    return file;
  } catch {
    // Discovery is a convenience: a read-only or missing data dir must never
    // stop the app from starting. The adapter is already up by this point.
    return undefined;
  }
}

function clearPortFile(dataDir) {
  const file = portFilePath(dataDir);
  if (!file) return;
  try {
    fs.rmSync(file, { force: true });
  } catch {
    /* nothing to clear */
  }
}

// Reads the port file and reports whether the process it names is still alive.
// Exported so the same staleness rule is testable and reusable by any reader
// (the extension follow-up in choda-deck will want exactly this).
function readPortFile(dataDir) {
  const file = portFilePath(dataDir);
  if (!file) return null;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (typeof parsed?.port !== "number") return null;
  let alive = false;
  try {
    // Signal 0 tests for existence without delivering anything.
    process.kill(parsed.pid, 0);
    alive = true;
  } catch {
    alive = false;
  }
  return { ...parsed, alive };
}

// TASK-1590 — spawnAdapter's promise settles at BOOT and then stops caring.
// Nothing watched the child afterwards, so an adapter that died at minute two
// left the window open and the proxy forwarding to a closed port: the app
// looked healthy while serving nothing, which is exactly what let the original
// misdiagnosis survive for weeks. Calling `onDeath` is what makes the failure
// reachable by the UI; the caller decides how to show it.
function watchAdapter({ child, dataDir, onDeath } = {}) {
  const handler = (code, signal) => {
    clearPortFile(dataDir);
    onDeath?.({ code, signal });
  };
  child.once("exit", handler);
  // Returned so before-quit can detach: a deliberate shutdown is not a death,
  // and reporting one would train the eye to ignore the real thing.
  return () => child.removeListener("exit", handler);
}

class AdapterBootError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = "AdapterBootError";
    this.cause = cause;
  }
}

// Spawns the adapter and resolves { child, port } once its boot line appears
// on stderr, or rejects with AdapterBootError if it exits/times out first —
// the caller (main.cjs) turns that into the visible error state (AC-7).
//
// TASK-3599 — `appVersion` (main.cjs passes app.getVersion()) reaches the adapter
// as CHODA_COMPANION_VERSION, which POST /improve/:ws/run stamps on each run
// record so the Improve screen can say "UI changed since last run". A standalone
// adapter has no such env and records null.
function spawnAdapter({ entry, dataDir, nodePath, modelDir, appVersion, port = "0", env = process.env, spawnFn = spawn } = {}) {
  const child = spawnFn(process.execPath, [entry], {
    env: {
      // File-based sync config first (defaults); a real process.env wins over it
      // so an explicit launcher/env override still takes precedence.
      ...(dataDir ? loadSyncEnv(dataDir) : {}),
      ...env,
      CHODA_COMPANION_PORT: String(port),
      ...(dataDir ? { CHODA_DATA_DIR: dataDir } : {}),
      ...(nodePath ? { NODE_PATH: nodePath } : {}),
      ...(modelDir ? { CHODA_EMBEDDING_MODEL_DIR: modelDir } : {}),
      ...(appVersion ? { CHODA_COMPANION_VERSION: appVersion } : {}),
      // process.execPath is the ELECTRON binary in a packaged app, not plain
      // node — without this, spawning it just launches a second Electron
      // instance (which quits immediately, exit code 0) instead of running
      // `entry` as a script. Harmless/no-op when execPath really is node
      // (dev, tests). Real bug found via an actual install, not testing —
      // this env var name is Electron's own documented mechanism for
      // exactly this ("run this script with Node, not as an app").
      ELECTRON_RUN_AS_NODE: "1",
    },
    windowsHide: true,
  });

  // Accumulated across chunks: the warning is multi-line, and a stream boundary can land
  // anywhere inside it. Matching per-chunk would miss it whenever the split is unlucky,
  // which is exactly the kind of bug that reproduces only on someone else's machine.
  let stderrSoFar = "";
  const dataDirWarning = { text: null };

  const portPromise = new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new AdapterBootError(`adapter did not report a listening port within ${BOOT_TIMEOUT_MS}ms`));
    }, BOOT_TIMEOUT_MS);

    child.stderr?.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      stderrSoFar += text;

      if (dataDirWarning.text === null) {
        const warn = DATA_DIR_WARNING_LINE.exec(stderrSoFar);
        if (warn) dataDirWarning.text = warn[0];
      }

      // Matched against the accumulated buffer, not the chunk: the warning above can push
      // the listen line across a chunk boundary, and matching per-chunk would then hang
      // boot until the 8s timeout.
      const match = LISTEN_LINE.exec(stderrSoFar);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });

    child.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new AdapterBootError("adapter process failed to start", err));
    });

    child.once("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new AdapterBootError(`adapter exited during boot (code ${code})`));
    });
  });

  return { child, portPromise, dataDirWarning };
}

module.exports = { resolveAdapterEntry, resolveDataDir, resolveNodePath, resolveModelDir, resolveBridgeToken, spawnAdapter, loadSyncEnv, AdapterBootError, LISTEN_LINE, DATA_DIR_WARNING_LINE, PORT_FILE_NAME, writePortFile, clearPortFile, readPortFile, watchAdapter };
