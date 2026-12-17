"use strict";
const { app, BrowserWindow, ipcMain, session, Menu, shell, clipboard, webContents } = require("electron");
const IS_MAC = process.platform === "darwin";
const path = require("path");
const fs = require("fs");
const videos = require("./videos");
const recorder = require("./recorder");
const edition = require("./edition");
const ctxMenu = require("./contextmenu");
const twitch = require("./twitchblock");
const thumbs = require("./thumbs");
const ytfilter = require("./ytfilter");
const history = require("./history");
const sessreset = require("./sessreset");
const filedl = require("./filedl");

let win;
const wins = new Set();
const aw = () => (global.__bnActiveWin ? global.__bnActiveWin() : win);
const cfgFile = () => path.join(app.getPath("userData"), "browserino.json");
function loadCfg() { try { return JSON.parse(fs.readFileSync(cfgFile(), "utf8")); } catch (_) { return {}; } }
function saveCfg(c) { try { fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 1)); } catch (_) {} }
let cfg = {};

const blocklist = JSON.parse(fs.readFileSync(path.join(__dirname, "blocklist.json"), "utf8"));
const blockerJs = fs.readFileSync(path.join(__dirname, "blocker.js"), "utf8");
const isAd = host => blocklist.some(d => host === d || host.endsWith("." + d));
const SECOND = new Set(["co", "com", "org", "net", "gov", "edu"]);
function site(host) {
  const p = host.split(".");
  if (p.length <= 2) return host;
  return SECOND.has(p[p.length - 2]) ? p.slice(-3).join(".") : p.slice(-2).join(".");
}
function hostOf(u) { try { return new URL(u).hostname; } catch (_) { return ""; } }

let blockedCount = 0;
// finestra a cui appartiene una pagina (webview); in mancanza, quella in primo piano
function ownerWin(wc) {
  try { const h = wc && wc.hostWebContents; const w = h && BrowserWindow.fromWebContents(h); if (w && !w.isDestroyed()) return w; } catch (_) {}
  const a = aw(); return a && !a.isDestroyed() ? a : null;
}
function sendUi(wc, ch, ...args) { const w = ownerWin(wc); if (w) w.webContents.send(ch, ...args); }
function tell(kind, detail, wc) {
  blockedCount++;
  sendUi(wc, "blocked", { n: blockedCount, kind, detail });
}

// picture in picture: cerca il video grande della pagina (anche dentro gli iframe) e lo stacca / riattacca
function pipJs(mode) {
  // mode: "toggle" (pulsante), "enter" (automatico: solo se il video sta andando), "exit" (automatico: solo se è in finestrina)
  const prep = "v.disablePictureInPicture=false;v.removeAttribute('disablepictureinpicture');await v.requestPictureInPicture();return 'on'";
  const body = mode === "exit"
    ? "if(document.pictureInPictureElement){await document.exitPictureInPicture();return 'off'}return 'none'"
    : mode === "enter"
      ? "if(document.pictureInPictureElement)return 'skip';var v=window.__bnBig&&window.__bnBig();if(!v||v.paused||v.ended)return 'none';" + prep
      : "if(document.pictureInPictureElement){await document.exitPictureInPicture();return 'off'}var v=window.__bnBig&&window.__bnBig();if(!v)return 'none';" + prep;
  return "(async function(){try{" + body + "}catch(e){return 'err:'+((e&&e.message)||e)}})()";
}
async function togglePip(wcId, mode) {
  mode = mode || "toggle";
  const wc = webContents.fromId(wcId);
  if (!wc || wc.isDestroyed()) return "none";
  let last = "none";
  const frames = [wc.mainFrame].concat(wc.mainFrame.framesInSubtree || []).filter((f, i, a) => a.indexOf(f) === i);
  for (const f of frames) {
    try {
      const r = await f.executeJavaScript(pipJs(mode), true);
      if (r === "on" || r === "off" || r === "skip") return r;
      if (r !== "none") last = r;
    } catch (_) {}
  }
  return last;
}

// trasforma le voci di contextmenu.js in un menu vero
function popup(items, wc, p, openTab) {
  const tpl = items.map(it => {
    if (it.sep) return { type: "separator" };
    return {
      label: it.label, enabled: it.enabled !== false,
      click: () => {
        try {
          switch (it.act) {
            case "newtab": openTab(it.arg); break;
            case "copytext": clipboard.writeText(it.arg); break;
            case "cut": wc.cut(); break;
            case "copy": wc.copy(); break;
            case "paste": wc.paste(); break;
            case "selectAll": wc.selectAll(); break;
            case "back": wc.goBack(); break;
            case "fwd": wc.goForward(); break;
            case "reload": wc.reload(); break;
            case "inspect": wc.inspectElement(p.x, p.y); break;
            case "pip": togglePip(wc.id); break;
            case "pastego": { Promise.resolve(clipboard.readText()).then(t => { t = String(t || "").trim(); if (t) sendUi(null, "pastego", t); }).catch(() => {}); break; }
          }
        } catch (e) {}
      }
    };
  });
  if (tpl.length) Menu.buildFromTemplate(tpl).popup({ window: aw() || undefined });
}

function setupGuest(wc) {
  let lastInput = -1e9;
  const now = () => Date.now();
  wc.on("before-input-event", (_e, input) => {
    if (input.type === "mouseDown" || input.type === "keyDown" || input.type === "touchStart") lastInput = now();
  });
  const trusted = () => now() - lastInput < 1500;

  wc.setWindowOpenHandler(({ url, disposition }) => {
    if ((trusted() || now() - lastMid < 900) && /^https?:/i.test(url) && !isAd(hostOf(url))) {
      // Ctrl+clic / clic centrale su un link: nuova scheda vera
      if (disposition === "background-tab" || disposition === "foreground-tab") {
        const wheel = now() - lastMid < 900; // rotella appena premuta: resta dove sei
        if (wheel && lastOpen.u === url && now() - lastOpen.t < 800) return { action: "deny" };
        if (wheel) lastOpen = { u: url, t: now() };
        sendUi(wc, "newtab", url, disposition === "foreground-tab" && !wheel);
        return { action: "deny" };
      }
      // altrimenti: nella stessa scheda, solo se l'ho chiesto io con un clic e resta nello stesso sito
      if (site(hostOf(url)) === site(hostOf(wc.getURL()))) { setImmediate(() => wc.loadURL(url)); return { action: "deny" }; }
    }
    tell("popup", url, wc);
    return { action: "deny" };
  });

  // clic destro nella pagina
  wc.on("context-menu", (_e, p) => {
    const items = ctxMenu.pageMenu(p, { canBack: wc.canGoBack(), canFwd: wc.canGoForward() });
    popup(items, wc, p, url => sendUi(wc, "newtab", url, true));
  });

  // scorciatoie anche quando il focus è dentro la pagina
  const FWD = new Set(["ctrl+t", "ctrl+w", "ctrl+tab", "ctrl+shift+tab", "ctrl+l", "ctrl+d", "ctrl+j", "ctrl+shift+r", "ctrl+shift+b", "ctrl+shift+p", "ctrl+shift+j", IS_MAC ? "ctrl+y" : "ctrl+h", "f5", "ctrl+f5", "ctrl+shift+delete", "alt+arrowleft", "alt+arrowright",
    "ctrl+1", "ctrl+2", "ctrl+3", "ctrl+4", "ctrl+5", "ctrl+6", "ctrl+7", "ctrl+8", "ctrl+9"]);
  wc.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    const combo = (input.control || (IS_MAC && input.meta) ? "ctrl+" : "") + (input.shift ? "shift+" : "") + (input.alt ? "alt+" : "") + String(input.key).toLowerCase();
    if (FWD.has(combo)) { e.preventDefault(); sendUi(wc, "shortcut", combo); }
  });

  wc.on("will-navigate", (e, url) => {
    if (cfg.blockJump === false) return;
    const from = hostOf(wc.getURL()), to = hostOf(url);
    if (!from || !to) return;
    if (isAd(to)) { e.preventDefault(); tell("pubblicità", url, wc); return; }
    if (site(from) !== site(to) && !trusted()) { e.preventDefault(); tell("salto", url, wc); }
  });
  wc.on("will-redirect", (e, url, _in, isMain) => {
    if (isMain && isAd(hostOf(url))) { e.preventDefault(); tell("pubblicità", url, wc); }
  });

  // messaggi del blocker per i tasti del mouse: ognuno porta un codice segreto di questa pagina, così un sito non può fingerli
  const tok = require("crypto").randomBytes(8).toString("hex");
  let lastOpen = { u: "", t: 0 }, lastMid = -1e9, burst = [];
  wc.on("console-message", (...a) => {
    const msg = typeof a[2] === "string" ? a[2] : (a[0] && a[0].message) || "";
    if (msg.slice(0, 6) !== "__bn__") return;
    const m = /^__bn__(open|mid|nav)__([0-9a-f]{16})__([\s\S]*)$/.exec(msg);
    if (!m || m[2] !== tok) return;
    if (m[1] === "mid") { lastMid = now(); }
    else if (m[1] === "nav") { sendUi(wc, "navstep", m[3] === "1" ? 1 : -1); }
    else {
      const u = m[3];
      burst = burst.filter(t => now() - t < 5000);
      if (/^https?:/i.test(u) && !isAd(hostOf(u)) && burst.length < 6 && !(lastOpen.u === u && now() - lastOpen.t < 800)) {
        burst.push(now()); lastOpen = { u, t: now() }; sendUi(wc, "newtab", u, false);
      }
    }
  });

  const blockerForPage = blockerJs.replace(/__BNTOK__/g, tok);
  const inject = () => { wc.executeJavaScript(blockerForPage).catch(() => {}); };
  wc.on("dom-ready", inject);
  wc.on("did-frame-finish-load", inject);

  videos.onGuest(wc);
  wc.on("console-message", (e, _lvl, msg) => {
    if (typeof msg !== "string") msg = (e && e.message) || ""; // Electron nuovi: il messaggio sta nell'evento
    if (msg.startsWith("__BN__:mse:")) {
      try { videos.noteMse(wc.id, msg.slice(11)); } catch (_) {}
    } else if (msg.startsWith("__BN__:found:")) {
      try { videos.addScraped(wc.id, JSON.parse(msg.slice(13))); } catch (_) {}
    } else if (msg === "__BN__:playing") {
      // Lo schermo intero automatico ora è spento (si usa il pulsante del player o il tasto F).
      // Chi lo rivuole: nel file di configurazione browserino.json mettere "autoFullscreen": true
      if (cfg.autoFullscreen !== true) return;
      wc.executeJavaScript(
        "(function(){var v=window.__bnBig&&window.__bnBig();if(v&&!document.fullscreenElement){(v.requestFullscreen||v.webkitRequestFullscreen).call(v)}})()", true).catch(() => {});
    } else if (msg.startsWith("__BN__:blocked:")) tell("pagina", msg.slice(15), wc);
  });

  wc.on("enter-html-full-screen", () => sendUi(wc, "player", true));
  wc.on("leave-html-full-screen", () => sendUi(wc, "player", false));
}

function setupSession(ses) {
  ses.webRequest.onBeforeRequest((d, cb) => {
    const h = hostOf(d.url);
    if (h && isAd(h) && d.resourceType !== "mainFrame") { blockedCount++; sendUi(d.webContents, "blocked", { n: blockedCount, kind: "pubblicità", detail: h }); return cb({ cancel: true }); }
    cb({});
  });
  ses.setPermissionRequestHandler((_wc, perm, cb) => cb(["fullscreen", "media", "clipboard-sanitized-write"].includes(perm)));
}

app.whenReady().then(() => {
  if (IS_MAC) {
    // menu minimo: copia/incolla funzionano, e Cmd+W / Cmd+T restano alle schede di Browserino
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: "appMenu" }, { role: "editMenu" },
      { label: "Vista", submenu: [{ role: "togglefullscreen" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "resetZoom" }] }
    ]));
  }
  cfg = loadCfg();
  if (cfg.blockJump === undefined) cfg.blockJump = true;
  const guestSes = session.fromPartition("persist:browserino");
  setupSession(guestSes);
  videos.init({ guestSes, getWin: () => aw(), isAd });
  // cattura passiva dei BaseUrl dei video (log su file, un indirizzo per riga)
  const bu = require("./baseurl").init({ ses: guestSes, getCfg: () => cfg, setCfg: p => { cfg = Object.assign(cfg, p); saveCfg(cfg); }, getWin: () => aw(),
    defaultFile: path.join(app.getPath("documents"), "Browserino", "baseurl_log.txt") });
  // cattura dei file bulk (archivi, media, documenti): file di log e configurazione propri
  require("./bulkurl").init({ ses: guestSes, tap: bu.tap, getCfg: () => cfg, setCfg: p => { cfg = Object.assign(cfg, p); saveCfg(cfg); }, getWin: () => aw(),
    defaultFile: path.join(app.getPath("documents"), "Browserino", "bulk_urls_log.txt"),
    confFile: path.join(app.getPath("documents"), "Browserino", "bulk_config.json") });
  const twDbg = m => { try { console.log(m); } catch (_) {} };
  twitch.set(guestSes, app.getPath("userData"), cfg.twitchAdblock !== false, twDbg);
  ipcMain.handle("thumb:make", async (_e, url) => { try { return { ok: true, data: await thumbs.make(url, guestSes) }; } catch (e) { return { ok: false, err: (e && e.message) || String(e) }; } });
  ipcMain.handle("pip", (_e, id, mode) => togglePip(id, mode));
  ytfilter.init({ ses: guestSes, dataDir: app.getPath("userData"), get: () => cfg.yt, set: v => { cfg.yt = v; saveCfg(cfg); }, dbg: twDbg });
  ipcMain.handle("twitch:set", (_e, on) => { cfg.twitchAdblock = !!on; saveCfg(cfg); return twitch.set(guestSes, app.getPath("userData"), !!on, twDbg); });
  recorder.init();
  history.init();
  // svuota cache / service worker / dati dei siti, solo su richiesta dell'utente (menu del pulsante ⟳)
  ipcMain.handle("sess:clear", async (_e, o) => {
    const r = await sessreset.clear(guestSes, o);
    try { videos.forgetNetwork(); } catch (_) {}
    return r;
  });
  filedl.init({ ses: guestSes, getWin: () => aw(), dataDir: app.getPath("userData") });

  // finestre: la prima è "win"; altre si aprono staccando una scheda. Gli avvisi vanno a quella in primo piano.
  function activeWin() {
    const f = BrowserWindow.getFocusedWindow();
    if (f && wins.has(f) && !f.isDestroyed()) return f;
    if (win && !win.isDestroyed()) return win;
    return [...wins].find(w => !w.isDestroyed()) || null;
  }
  global.__bnActiveWin = activeWin;
  function createWin(url, x, y) {
    const o = {
      width: 1280, height: 800, backgroundColor: "#0a0a0b", title: edition.demo ? "Browserino Demo" : "Browserino", autoHideMenuBar: true, icon: path.join(__dirname, "build", "icon.png"),
      webPreferences: { preload: path.join(__dirname, "preload.js"), webviewTag: true, contextIsolation: true, nodeIntegration: false }
    };
    if (Number.isFinite(x) && Number.isFinite(y)) { o.x = Math.round(x - 200); o.y = Math.round(y - 20); }
    const w = new BrowserWindow(o);
    wins.add(w);
    w.on("closed", () => { wins.delete(w); if (w === win) win = activeWin(); });
    // Windows: il tasto laterale del mouse arriva come comando della finestra
    w.on("app-command", (_e, cmd) => {
      if (cmd === "browser-backward") w.webContents.send("navstep", -1);
      else if (cmd === "browser-forward") w.webContents.send("navstep", 1);
    });
    w.loadFile(path.join(__dirname, "ui", "index.html"), url ? { query: { url } } : {});
    // clic destro sulla barra indirizzi e sugli altri campi dell'interfaccia
    w.webContents.on("context-menu", (_e, p) => {
      if (!p.isEditable) return;
      popup(ctxMenu.addrMenu(p), w.webContents, p, () => {});
    });
    return w;
  }
  win = createWin();
  ipcMain.handle("tab:tear", (_e, u, x, y) => {
    if (!/^https?:\/\//i.test(String(u || ""))) return false;
    createWin(u, x, y); return true;
  });

  app.on("web-contents-created", (_e, wc) => { if (wc.getType() === "webview") setupGuest(wc); });

  ipcMain.handle("cfg:get", () => cfg);
  ipcMain.handle("cfg:set", (_e, patch) => { cfg = Object.assign(cfg, patch); saveCfg(cfg); return cfg; });
  ipcMain.on("fs", (e, on) => { const w = BrowserWindow.fromWebContents(e.sender) || aw(); if (w) w.setFullScreen(!!on); });
  ipcMain.handle("edition:get", () => ({ demo: edition.demo, fraction: edition.fraction, recSecs: edition.recSecs, hasBuy: /^https?:\/\//i.test(edition.buyUrl) }));
  ipcMain.handle("edition:buy", () => { if (/^https?:\/\//i.test(edition.buyUrl)) { shell.openExternal(edition.buyUrl); return true; } return false; });
});
app.on("window-all-closed", () => app.quit());
