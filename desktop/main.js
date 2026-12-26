// Sotto desktop panel.
//
// A small frameless window with the live Sotto page in it. The window is
// created with setContentProtection(true), which on Windows 10 (2004+) and
// Windows 11 makes Windows keep the window out of every screen capture.
// Chrome, Edge, Teams and Zoom screen shares use those capture APIs, so this
// window does not appear in what the other side sees.
//
// It is NOT a guarantee. See README.md for the cases where it does not work.

const { app, BrowserWindow, globalShortcut, desktopCapturer, session, ipcMain } =
  require("electron");

const BASE = (process.env.SOTTO_URL || "https://sotto-ymtx2f.freebuff.site").replace(
  /\/+$/,
  "",
);
const START = /^https?:\/\//.test(process.env.SOTTO_PATH || "")
  ? process.env.SOTTO_PATH
  : BASE + (process.env.SOTTO_PATH || "/dashboard");

const SELFTEST = process.argv.includes("--selftest");
// Grabs the screen with the same Windows capture API that Chrome, Edge, Teams
// and Zoom screen shares use, then counts the panel's own pixels in the grab.
const CAPTURE_PROBE = process.argv.includes("--capture-probe");
const BAR_HEIGHT = 28;
// Test hooks: a fixed page and position, so a screen capture can be compared.
const TEST_PAGE = process.env.SOTTO_PANEL_TEST_PAGE || null;
const POS = (process.env.SOTTO_PANEL_POS || "")
  .split(",")
  .map((n) => parseInt(n, 10));

let win = null;
// Two switches the user can flip while a call runs.
let shielded = process.env.SOTTO_SHIELD !== "0"; // keep the panel out of screen capture
let floating = true; // stay on top of other windows

function log(...args) {
  console.log("[sotto-panel]", ...args);
}

// ---------------------------------------------------------------------------
// Permissions the page needs: microphone, and the screen share for call audio.
// Without these Electron refuses both and the call page cannot start.
// ---------------------------------------------------------------------------
function wirePermissions() {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    const allowed = new Set([
      "media",
      "display-capture",
      "audioCapture",
      "videoCapture",
      "clipboard-read",
      "clipboard-write",
      "clipboard-sanitized-write",
      "fullscreen",
      "notifications",
    ]);
    callback(allowed.has(permission));
  });

  ses.setPermissionCheckHandler((_wc, permission) => {
    const allowed = new Set([
      "media",
      "display-capture",
      "audioCapture",
      "videoCapture",
      "clipboard-read",
      "clipboard-write",
      "clipboard-sanitized-write",
      "fullscreen",
      "notifications",
    ]);
    return allowed.has(permission);
  });

  // The call page asks for a screen share to hear the interviewer. Answer it
  // without a picker: the primary screen's picture plus its sound (loopback).
  // The picture is thrown away by the page; only the audio is used.
  ses.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 0, height: 0 },
        });
        if (!sources.length) {
          callback({});
          return;
        }
        callback({ video: sources[0], audio: "loopback" });
      } catch (err) {
        log("screen share failed:", err && err.message);
        callback({});
      }
    },
    { useSystemPicker: false },
  );
}

// ---------------------------------------------------------------------------
// The title bar. The page itself is the Sotto site, so the drag handle and the
// window buttons are added to the page from here.
// ---------------------------------------------------------------------------
const BAR_CSS = `
#sotto-bar {
  position: fixed; inset: 0 0 auto 0; height: ${BAR_HEIGHT}px; z-index: 2147483647;
  -webkit-app-region: drag; display: flex; align-items: center; gap: 8px;
  padding: 0 6px 0 10px; font: 600 11px/1 ui-sans-serif, system-ui, sans-serif;
  letter-spacing: .04em; text-transform: uppercase; color: #94a3b8;
  background: rgba(9, 13, 19, .97); border-bottom: 1px solid rgba(255,255,255,.09);
  user-select: none; cursor: default;
}
#sotto-bar .sotto-dot {
  width: 7px; height: 7px; border-radius: 50%; background: #34d399;
  box-shadow: 0 0 7px rgba(52,211,153,.9); flex: none;
}
#sotto-bar.is-open .sotto-dot { background: #fbbf24; box-shadow: 0 0 7px rgba(251,191,36,.9); }
#sotto-bar .sotto-name { color: #cbd5e1; }
#sotto-bar .sotto-hint { color: #64748b; text-transform: none; letter-spacing: 0; font-weight: 500; }
#sotto-bar .sotto-gap { flex: 1; }
#sotto-bar button {
  -webkit-app-region: no-drag; all: unset; cursor: pointer; width: 22px; height: 20px;
  display: grid; place-items: center; border-radius: 5px; color: #cbd5e1;
  font: 600 13px/1 system-ui; text-transform: none;
}
#sotto-bar button:hover { background: rgba(255,255,255,.13); }
body { margin-top: ${BAR_HEIGHT}px !important; }
`;

function barHtml() {
  return (
    '<div id="sotto-bar" class="' +
    (shielded ? "" : "is-open") +
    '">' +
    '<span class="sotto-dot"></span>' +
    '<span class="sotto-name">Sotto</span>' +
    '<span class="sotto-hint" id="sotto-hint">' +
    (shielded ? "hidden from screen share" : "VISIBLE in screen share") +
    "</span>" +
    '<span class="sotto-gap"></span>' +
    '<button id="sotto-hide" title="Hide (Ctrl+Shift+H)">&#8211;</button>' +
    '<button id="sotto-shield" title="Toggle hiding from screen share (Ctrl+Shift+P)">&#9673;</button>' +
    '<button id="sotto-close" title="Close (Ctrl+Shift+Q)">&#10005;</button>' +
    "</div>"
  );
}

function injectBar() {
  const wc = win && win.webContents;
  if (!wc || wc.isDestroyed()) return;
  wc.insertCSS(BAR_CSS).catch(() => {});
  const script = `(() => {
    const old = document.getElementById('sotto-bar');
    if (old) old.remove();
    const host = document.createElement('div');
    host.innerHTML = ${JSON.stringify(barHtml())};
    const bar = host.firstElementChild;
    document.documentElement.appendChild(bar);
    const api = window.sottoPanel || {};
    const on = (id, fn) => { const el = document.getElementById(id); if (el && fn) el.onclick = fn; };
    on('sotto-hide', () => api.hidePanel && api.hidePanel());
    on('sotto-shield', () => api.toggleShield && api.toggleShield());
    on('sotto-close', () => api.close && api.close());
  })();`;
  wc.executeJavaScript(script, true).catch(() => {});
}

function pushState() {
  if (!win || win.isDestroyed()) return;
  win.webContents.send("panel:state", { shielded, floating });
  injectBar();
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
function applyLevels() {
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(floating, "screen-saver");
  win.setContentProtection(shielded);
}

function createWindow() {
  win = new BrowserWindow({
    width: 470,
    height: 620,
    minWidth: 320,
    minHeight: 220,
    x: POS.length === 2 && !Number.isNaN(POS[0]) ? POS[0] : undefined,
    y: POS.length === 2 && !Number.isNaN(POS[1]) ? POS[1] : undefined,
    frame: false,
    show: false,
    backgroundColor: "#090d13",
    title: "Sotto",
    webPreferences: {
      partition: "persist:sotto-panel",
      preload: require("node:path").join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  applyLevels();
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.loadURL(TEST_PAGE || START);
  win.webContents.on("did-finish-load", () => {
    win.setTitle("Sotto");
    injectBar();
  });
  // Sign-in and navigation inside the site keep the bar.
  win.webContents.on("did-navigate-in-page", injectBar);

  win.once("ready-to-show", () => {
    win.showInactive();
    // Windows only takes the capture flag on a window that already exists on
    // screen, so it is applied again here.
    applyLevels();
    if (SELFTEST) setTimeout(runSelftest, 2500);
    if (CAPTURE_PROBE) setTimeout(runCaptureProbe, 3000);
  });

  win.on("closed", () => {
    win = null;
  });
}

function toggleShield() {
  shielded = !shielded;
  applyLevels();
  log("screen-capture hiding is now", shielded ? "ON" : "OFF");
  pushState();
}

function toggleVisible() {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible()) win.hide();
  else {
    win.showInactive();
    win.focus();
  }
}

// ---------------------------------------------------------------------------
// IPC from the injected title bar
// ---------------------------------------------------------------------------
ipcMain.on("panel:close", () => win && win.close());
ipcMain.on("panel:minimize", () => win && win.minimize());
ipcMain.on("panel:toggle-shield", toggleShield);
ipcMain.on("panel:hide", toggleVisible);
ipcMain.handle("panel:state", () => ({ shielded, floating }));

// ---------------------------------------------------------------------------
// Self-test: load the page, report what was applied, then quit.
// Used to check the app without leaving a window on the user's screen.
// ---------------------------------------------------------------------------
async function runSelftest() {
  const report = {
    loadedUrl: win && !win.isDestroyed() ? win.webContents.getURL() : null,
    titleLoaded: win && !win.isDestroyed() ? win.webContents.getTitle() : null,
    shieldedFlag: shielded,
    floatingFlag: floating,
    size: win && !win.isDestroyed() ? win.getSize() : null,
  };
  try {
    report.bar = await win.webContents.executeJavaScript(
      `!!document.getElementById('sotto-bar')`,
      true,
    );
  } catch (err) {
    report.bar = "error: " + (err && err.message);
  }
  try {
    report.hasBridge = await win.webContents.executeJavaScript(
      `!!(window.sottoPanel && window.sottoPanel.close)`,
      true,
    );
  } catch {
    report.hasBridge = false;
  }
  console.log("SELFTEST " + JSON.stringify(report));
  app.exit(0);
}

// ---------------------------------------------------------------------------
// Capture probe: catch the screen through the Windows capture path and count
// how many of the panel's pixels came back. Zero means the panel was hidden.
// ---------------------------------------------------------------------------
async function runCaptureProbe() {
  try {
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 1920, height: 1080 },
    });
    const img = sources[0].thumbnail;
    const size = img.getSize();
    const bmp = img.toBitmap(); // BGRA, row-major
    let magenta = 0;
    let sampled = 0;
    for (let y = 0; y < size.height; y += 2) {
      for (let x = 0; x < size.width; x += 2) {
        const i = (y * size.width + x) * 4;
        const b = bmp[i];
        const g = bmp[i + 1];
        const r = bmp[i + 2];
        sampled++;
        if (r > 200 && g < 90 && b > 200) magenta++;
      }
    }
    console.log(
      "CAPTURE_PROBE " +
        JSON.stringify({
          shielded,
          source: sources[0].name,
          grabSize: size,
          sampled,
          magentaPixels: magenta,
          panelVisibleInCapture: magenta > 50,
        }),
    );
  } catch (err) {
    console.log("CAPTURE_PROBE failed: " + (err && err.message));
  }
  app.exit(0);
}

// ---------------------------------------------------------------------------
app.whenReady().then(() => {
  app.setAppUserModelId("com.sotto.panel");
  // The call page starts its audio graph on load, before any click.
  app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
  wirePermissions();
  createWindow();

  globalShortcut.register("Control+Shift+H", toggleVisible);
  globalShortcut.register("Control+Shift+P", toggleShield);
  globalShortcut.register("Control+Shift+Q", () => app.quit());

  app.on("activate", () => {
    if (!win) createWindow();
  });
});

app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => globalShortcut.unregisterAll());
