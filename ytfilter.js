"use strict";
// Collega il filtro di YouTube (yt-filter.js) a Browserino: lo registra come script di precaricamento dentro le pagine di youtube.com
// (parte prima della pagina, così non si vede lo "sfarfallio"), tiene le impostazioni e le rimanda alle schede quando cambiano.
const fs = require("fs");
const path = require("path");
const { ipcMain, webContents } = require("electron");
const ID = "bn-yt";

const OPT_KEYS = ["shorts", "ads", "extra", "chips", "home", "related", "comments", "endcards", "autoplay"];
const DEFAULTS = { on: true, only: false, opts: { shorts: true, ads: true, extra: true, chips: false, home: false, related: false, comments: false, endcards: true, autoplay: false }, chans: [] };

function clean(x) {
  const o = Object.assign({}, DEFAULTS.opts), src = x && typeof x === "object" ? x : {};
  if (src.opts && typeof src.opts === "object") for (const k of OPT_KEYS) if (k in src.opts) o[k] = !!src.opts[k];
  const str = (v, n) => String(v == null ? "" : v).slice(0, n);
  const chans = (Array.isArray(src.chans) ? src.chans : []).slice(0, 300)
    .map(c => ({ key: str(c && c.key, 120).toLowerCase(), id: str(c && c.id, 60), name: str(c && c.name, 120) }))
    .filter(c => c.key || c.name);
  return { on: src.on !== false, only: !!src.only, opts: o, chans };
}

function buildPreload(dataDir) {
  const body = fs.readFileSync(path.join(__dirname, "yt-filter.js"), "utf8");
  const file = path.join(dataDir, "bn-yt-preload.js");
  fs.writeFileSync(file,
    "const { contextBridge, ipcRenderer } = require('electron');\n" +
    "if (/(^|\\.)youtube\\.com$/.test(location.hostname)) {\n" +
    "  var s0 = null; try { s0 = ipcRenderer.sendSync('yt:get'); } catch (e) {}\n" +
    "  if (s0) {\n" +
    "    try { contextBridge.executeInMainWorld({ func: function (s) {\n" + body + "\n}, args: [s0] }); } catch (e) {}\n" +
    "    ipcRenderer.on('yt:set', function (_e, n) { try { contextBridge.executeInMainWorld({ func: function (n) { if (window.__bnYT) window.__bnYT.set(n); }, args: [n] }); } catch (e) {} });\n" +
    "  }\n" +
    "}\n");
  return file;
}

// ses: sessione delle schede; get()/set(obj): leggono e salvano le impostazioni nella configurazione di Browserino
function init({ ses, dataDir, get, set, dbg }) {
  const state = () => clean(get());
  ipcMain.on("yt:get", e => { try { e.returnValue = state(); } catch (_) { e.returnValue = null; } });
  ipcMain.handle("yt:load", () => state());
  ipcMain.handle("yt:save", (_e, obj) => {
    const c = clean(obj); set(c);
    for (const wc of webContents.getAllWebContents()) { try { if (wc.getType() === "webview" && !wc.isDestroyed()) wc.send("yt:set", c); } catch (_) {} }
    return c;
  });
  ipcMain.handle("yt:channel", async (_e, wcId) => {
    try {
      const wc = webContents.fromId(wcId); if (!wc || wc.isDestroyed()) return null;
      const r = await wc.mainFrame.executeJavaScript("window.__bnYT ? JSON.stringify(window.__bnYT.channel()) : 'null'");
      return JSON.parse(r);
    } catch (_) { return null; }
  });
  try {
    if (typeof ses.registerPreloadScript !== "function") { dbg("ℹ youtube: precaricamento non disponibile in questa versione di Electron"); return; }
    try { ses.unregisterPreloadScript(ID); } catch (_) {}
    ses.registerPreloadScript({ type: "frame", filePath: buildPreload(dataDir), id: ID });
    dbg("ℹ youtube: filtro registrato");
  } catch (e) { dbg("ℹ youtube: filtro non registrato (" + (e && e.message) + ")"); }
}

module.exports = { init, clean, DEFAULTS };
