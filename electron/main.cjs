// TASK-1437 — Electron shell: spawns the companion adapter as a child process,
// serves the built web UI + proxies /api to it over a local static-proxy
// server (see static-proxy-server.cjs for why), and opens one window. No
// changes to the adapter (choda-deck repo) or packages/web's own source.

const { app, BrowserWindow, clipboard, dialog, Menu, Tray, Notification, nativeImage, session, desktopCapturer, ipcMain, shell, nativeTheme } = require("electron");
const path = require("node:path");
const { resolveAdapterEntry, resolveDataDir, resolveNodePath, resolveModelDir, resolveBridgeToken, spawnAdapter, writePortFile, clearPortFile, watchAdapter } = require("./adapter-launcher.cjs");
const { createStaticProxyServer } = require("./static-proxy-server.cjs");
const { configureLoginItem } = require("./login-item.cjs");
const { initUpdater } = require("./updater.cjs");
const { createDisplayMediaHandler } = require("./display-media.cjs");
const { createOpenFolderHandler } = require("./open-folder.cjs");
const { createOpenHtmlHandler, workspaceCwdResolver } = require("./open-html.cjs");
const { createSecretsHandlers, workspaceLister } = require("./secrets.cjs");
const { createAttentionReminder, fileStore } = require("./attention-reminder.cjs");
const { createThemeHandler, fileStore: themeFileStore } = require("./theme.cjs");
const fs = require("node:fs");

// PNG works for the window + tray; packaged builds also bake the .ico into the
// exe via electron-builder. Same asset english-companion uses for its tray.
const appIcon = nativeImage.createFromPath(path.join(__dirname, "..", "public", "icon.png"));

// Set once initUpdater runs (packaged + token present); the tray grows a
// "Restart to update" entry when a new version has been downloaded — mirrors
// english-companion's update surface.
let tray = null;
let updater = null;

function showWindow() {
  const [win] = BrowserWindow.getAllWindows();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// The tray only carries the update affordance here (no close-to-tray) — closing
// the last window still quits, same as before. The "Restart to update to vX"
// item appears once an update has downloaded, exactly like english-companion.
function setTrayMenu(updateVersion) {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Choda Companion", click: () => showWindow() },
      ...(updateVersion
        ? [
            {
              label: `Restart to update to v${updateVersion}`,
              click: () => updater?.quitAndInstall(),
            },
          ]
        : []),
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
}

function createTray() {
  tray = new Tray(appIcon.resize({ width: 16, height: 16 }));
  tray.setToolTip("Choda Companion");
  setTrayMenu(null);
  tray.on("click", () => showWindow());
}

// AC-6 — a second launch (or a launch while auto-started instance is already
// running) focuses the existing window instead of spawning a second adapter
// against the same SQLite file.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    showWindow();
  });

  let adapterChild = null;

  app.whenReady().then(async () => {
    configureLoginItem({ app, isPackaged: app.isPackaged });

    // TASK-1494 — screen capture. Electron ships no built-in screen picker, so a
    // renderer getDisplayMedia() call rejects unless we handle the request here.
    // TASK-1964 moved the callback into display-media.cjs and added loopback
    // audio, so a meeting recording can capture the remote party. See that file
    // for why the microphone is deliberately NOT mixed in here.
    session.defaultSession.setDisplayMediaRequestHandler(createDisplayMediaHandler({ desktopCapturer }));

    const staticDir = path.join(__dirname, "..", "packages", "web", "dist");
    const entry = resolveAdapterEntry({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath });
    const dataDir = resolveDataDir({ isPackaged: app.isPackaged, userDataPath: app.getPath("userData") });
    const nodePath = resolveNodePath({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath });
    const modelDir = resolveModelDir({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath });

    // TASK-1590 AC-2 — clear any port file left by a previous run BEFORE the
    // adapter is spawned. Between here and a successful boot there is no file
    // at all, so a reader can never catch a stale port that looks current;
    // combined with the pid in the file, staleness is unrepresentable rather
    // than merely detectable.
    clearPortFile(dataDir);

    let apiPort;
    let dataDirWarning;
    try {
      const spawned = spawnAdapter({ entry, dataDir, nodePath, modelDir, appVersion: app.getVersion() });
      adapterChild = spawned.child;
      dataDirWarning = spawned.dataDirWarning;
      apiPort = await spawned.portPromise;
    } catch (err) {
      // AC-7 — adapter crash/bind-failure during boot surfaces a visible
      // error, never a blank/frozen window.
      dialog.showErrorBox(
        "Choda Companion couldn't start",
        `The local adapter failed to boot:\n\n${err.message}\n\nCheck the logs and try again.`,
      );
      app.quit();
      return;
    }

    // TASK-1590 AC-1 — publish the adapter's real address now that it is known
    // and confirmed listening. Anything outside this process (the extension, a
    // curl check, a verification pass) reads it from here instead of guessing
    // 7338, which the app has never bound.
    writePortFile({ dataDir, port: apiPort, pid: adapterChild.pid });

    // TASK-1590 AC-3 — from here on the adapter dying is a visible event, not a
    // silent one. Without this the window stays open, the proxy keeps
    // forwarding to a dead port, and the app reports nothing wrong.
    const detachAdapterWatch = watchAdapter({
      child: adapterChild,
      dataDir,
      onDeath: ({ code, signal }) => {
        dialog.showErrorBox(
          "Choda Companion stopped serving",
          `The local adapter exited (${signal ? `signal ${signal}` : `code ${code}`}).\n\n` +
            "The window is still open but nothing behind it is running — data will not load or save. " +
            "Quit and reopen Choda Companion.",
        );
      },
    });

    // TASK-1510 AC-1 — the adapter found no database where it was told to look, while
    // another location has one. Say so BEFORE the window opens showing an empty board,
    // because "silently empty" is the failure mode that makes someone think their data
    // is gone. Only the app can ask; the adapter can only warn to stderr.
    //
    // Non-blocking by design: the app still starts. An empty dir is legitimate on a
    // genuine first run, and refusing to boot because a directory exists elsewhere would
    // be worse than the bug. The dialog states the fix rather than performing it —
    // migrating a live database behind someone's back is not a decision to take for them.
    if (dataDirWarning?.text) {
      dialog.showMessageBoxSync({
        type: "warning",
        title: "Choda Companion — no data found here",
        message: "This install is starting with an empty database.",
        detail:
          `${dataDirWarning.text}\n\n` +
          `Currently reading: ${dataDir ?? "(adapter default)"}\n\n` +
          "Nothing has been deleted. To use the existing data, quit and set CHODA_DATA_DIR " +
          "to that folder, or link it — see docs/data-directory.md in the choda-deck repo.",
        buttons: ["Continue anyway"],
        noLink: true,
      });
    }

    // TASK-1503 — read the bridge token from the same data dir the adapter uses
    // and hand it to the proxy, so token-gated routes (POST /capture) work from
    // the web shell. Stays in the main process; never reaches the renderer.
    const bridgeToken = resolveBridgeToken({ dataDir });
    const uiServer = createStaticProxyServer({ staticDir, apiPort, bridgeToken });
    uiServer.listen(0, "127.0.0.1", () => {
      const { port: uiPort } = uiServer.address();
      // TASK-2482 — apply the theme chosen in the sidebar foot BEFORE the window
      // exists, so the title bar and the background behind the first paint
      // already match it. Without this a dark choice opens on a white flash.
      const theme = createThemeHandler({
        nativeTheme,
        store: themeFileStore(fs, path.join(app.getPath("userData"), "theme.json")),
      });
      const backgroundColor = theme.applyStored();
      console.log(`[electron] serving UI on http://127.0.0.1:${uiPort} (adapter on 127.0.0.1:${apiPort})`);
      const win = new BrowserWindow({
        width: 1280,
        height: 800,
        show: false, // show maximized once ready, to avoid a 1280×800 flash
        icon: appIcon,
        backgroundColor,
        webPreferences: {
          // NFR Security — no devtools/remote debugging surface in production.
          devTools: !app.isPackaged,
          contextIsolation: true,
          nodeIntegration: false,
          // TASK-2050 — the renderer's only bridge to main. It exposes one
          // function; see preload.cjs for why it is not a generic invoke.
          preload: path.join(__dirname, "preload.cjs"),
        },
      });
      // Open filling the screen (maximized, title bar kept) — the shell is
      // wide (boards, graph). ready-to-show avoids a small-then-grow flash.
      win.once("ready-to-show", () => {
        win.maximize();
        win.show();
      });
      // TASK-2050 — the allowed roots are decided HERE, from this process's own
      // configuration, and closed over by the handler. A request can never name
      // one. CHODA_VAULT_DIR is the same source the adapter reads (see
      // service-factory.ts); unset means no vault root, and with no roots at
      // all nothing opens.
      ipcMain.handle(
        "choda:open-folder",
        (() => {
          // CHODA_VAULT_DIR is the same source the adapter reads (see
          // service-factory.ts). Unset means no vault, and then nothing opens.
          const openFolder = createOpenFolderHandler({
            shell,
            vaultDir: process.env.CHODA_VAULT_DIR?.trim(),
          });
          return (_event, requestedPath) => openFolder(requestedPath);
        })()
      );
      // TASK-2145 — open a workspace .html report in the default browser. Built
      // like open-folder: the workspace root is looked up HERE, on the adapter,
      // with the bridge token this process holds; the renderer sends only an id
      // and a relative path, and anything but an .html/.htm file is refused.
      ipcMain.handle(
        "choda:open-html",
        (() => {
          const openHtml = createOpenHtmlHandler({
            shell,
            resolveWorkspaceCwd: workspaceCwdResolver({ apiPort, bridgeToken }),
          });
          return (_event, workspaceId, relPath) => openHtml(workspaceId, relPath);
        })()
      );
      // Quick-copy credentials from each workspace's sensitive_information/.
      // The renderer lists names and asks for a copy; the value is read and put
      // on the clipboard HERE. Only reveal (an explicit eye-icon click) returns
      // a value to the renderer.
      const secrets = createSecretsHandlers({
        listWorkspaces: workspaceLister({ apiPort, bridgeToken }),
        clipboard,
      });
      ipcMain.handle("choda:list-secret-files", () => secrets.listFiles());
      ipcMain.handle("choda:list-secrets", (_event, workspaceId) => secrets.listEntries(workspaceId));
      ipcMain.handle("choda:copy-secret", (_event, workspaceId, file, key) =>
        secrets.copy(workspaceId, file, key)
      );
      ipcMain.handle("choda:reveal-secret", (_event, workspaceId, file, key) =>
        secrets.reveal(workspaceId, file, key)
      );
      ipcMain.handle("choda:save-secret", (_event, workspaceId, file, kind, value) =>
        secrets.save(workspaceId, file, kind, value)
      );
      ipcMain.handle("choda:delete-secret", (_event, workspaceId, file) =>
        secrets.remove(workspaceId, file)
      );
      // TASK-2482 — the renderer names one of three modes; theme.cjs refuses the rest.
      ipcMain.handle("choda:set-theme", (_event, mode) => theme.set(mode));
      ipcMain.on("choda:get-theme", (event) => {
        event.returnValue = theme.current();
      });

      win.loadURL(`http://127.0.0.1:${uiPort}/`);
      createTray();

      // TASK-2382 — once a day, tell Butter on the desktop when automated
      // sources left items for him (the decide screen only helps once the app
      // is open). Checked at start and every 5 minutes; the module enforces
      // "not before 09:05, at most once a day, never for 0 or an unreachable
      // adapter". The bridge token stays in this process.
      const reminder = createAttentionReminder({
        fetchPending: async () => {
          const res = await fetch(`http://127.0.0.1:${apiPort}/inbox/pending`, {
            headers: bridgeToken ? { "x-choda-bridge-token": bridgeToken } : {},
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return (await res.json()).items;
        },
        notify: ({ title, body, onClick }) => {
          const n = new Notification({ title, body, icon: appIcon });
          n.on("click", onClick);
          n.show();
        },
        openDecide: () => {
          showWindow();
          win.webContents.executeJavaScript('location.hash = "#/decide"').catch(() => {});
        },
        store: fileStore(fs, path.join(app.getPath("userData"), "attention-reminder.json")),
      });
      reminder.tick({ startup: true }).catch(() => {});
      setInterval(() => reminder.tick().catch(() => {}), 5 * 60 * 1000).unref();
    });

    app.on("before-quit", () => {
      // Detach first: a deliberate shutdown must not raise the death dialog
      // (AC-3's control case — the error state has to be able to NOT fire).
      detachAdapterWatch();
      clearPortFile(dataDir);
      adapterChild?.kill();
    });

    // Auto-update (GitHub Releases: public feed, or private with a token — see
    // updater.cjs). Packaged builds only — dev runs have no app-update.yml and
    // would just error immediately.
    if (app.isPackaged) {
      const { autoUpdater } = require("electron-updater");
      updater = initUpdater({
        autoUpdater,
        userDataDir: app.getPath("userData"),
        // Same surface as english-companion: a desktop notification + a
        // "Restart to update to vX" tray item. Falls back to install-on-quit if
        // the user ignores both (autoInstallOnAppQuit in updater.cjs).
        onUpdateReady: (info) => {
          setTrayMenu(info.version);
          new Notification({
            title: "Choda Companion update ready",
            body: `v${info.version} downloaded — restart from the tray menu to install.`,
            icon: appIcon,
          }).show();
        },
      });
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
