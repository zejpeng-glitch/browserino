"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("bn", {
  getCfg: () => ipcRenderer.invoke("cfg:get"),
  setCfg: p => ipcRenderer.invoke("cfg:set", p),
  onBlocked: cb => ipcRenderer.on("blocked", (_e, d) => cb(d)),
  onPlayer: cb => ipcRenderer.on("player", (_e, on) => cb(on)),
  fullscreen: on => ipcRenderer.send("fs", on),
  // video
  onVideos: cb => ipcRenderer.on("videos", (_e, l) => cb(l)),
  vidPlay: id => ipcRenderer.invoke("vid:play", id),
  vidDownload: (id, mode) => ipcRenderer.invoke("vid:dl", id, mode || "video"),
  vidCapture: id => ipcRenderer.invoke("vid:capture", id),
  vidClear: () => ipcRenderer.invoke("vid:clear"),
  vidCtl: (id, action) => ipcRenderer.invoke("vid:ctl", id, action),
  onDl: cb => ipcRenderer.on("vid:dl", (_e, d) => cb(d)),
  // debug video
  dbgGet: () => ipcRenderer.invoke("dbg:get"),
  dbgOpen: () => ipcRenderer.invoke("dbg:open"),
  onDbg: cb => ipcRenderer.on("dbg", (_e, l) => cb(l)),
  // download di file (pannello ⬇)
  filesList: () => ipcRenderer.invoke("files:list"),
  filesCtl: (id, action) => ipcRenderer.invoke("files:ctl", id, action),
  onFile: cb => ipcRenderer.on("files:dl", (_e, r) => cb(r)),
  // pulizia della sessione dei siti
  sessClear: o => ipcRenderer.invoke("sess:clear", o),
  // cattura BaseUrl
  buGet: () => ipcRenderer.invoke("bu:get"),
  buSet: v => ipcRenderer.invoke("bu:set", v),
  buFile: () => ipcRenderer.invoke("bu:file"),
  buReveal: () => ipcRenderer.invoke("bu:reveal"),
  bkGet: () => ipcRenderer.invoke("bk:get"),
  bkSet: v => ipcRenderer.invoke("bk:set", v),
  bkFile: () => ipcRenderer.invoke("bk:file"),
  bkReveal: () => ipcRenderer.invoke("bk:reveal"),
  bkApi: v => ipcRenderer.invoke("bk:api", v),
  bkConf: () => ipcRenderer.invoke("bk:conf"),
  bkReload: () => ipcRenderer.invoke("bk:reload"),
  onBulkUrl: cb => ipcRenderer.on("bulkurl", (_e, d) => cb(d)),
  onBaseUrl: cb => ipcRenderer.on("baseurl", (_e, d) => cb(d)),
  // stacca una scheda in una nuova finestra
  tabTear: (u, x, y) => ipcRenderer.invoke("tab:tear", u, x, y),
  // cronologia
  histAdd: (u, t) => ipcRenderer.send("hist:add", u, t),
  histTitle: (u, t) => ipcRenderer.send("hist:title", u, t),
  histList: (q, n) => ipcRenderer.invoke("hist:list", q, n),
  histDel: (ts, u) => ipcRenderer.invoke("hist:del", ts, u),
  histClear: range => ipcRenderer.invoke("hist:clear", range),
  // schede
  vidActive: id => ipcRenderer.invoke("vid:active", id),
  thumb: url => ipcRenderer.invoke("thumb:make", url),
  ytLoad: () => ipcRenderer.invoke("yt:load"),
  ytSave: o => ipcRenderer.invoke("yt:save", o),
  ytChannel: id => ipcRenderer.invoke("yt:channel", id),
  pip: (id, mode) => ipcRenderer.invoke("pip", id, mode),
  twitchSet: on => ipcRenderer.invoke("twitch:set", on),
  onPasteGo: cb => ipcRenderer.on("pastego", (_e, t) => cb(t)),
  onNewTab: cb => ipcRenderer.on("newtab", (_e, url, fg) => cb(url, fg)),
  onNavStep: cb => ipcRenderer.on("navstep", (_e, d) => cb(d)),
  onShortcut: cb => ipcRenderer.on("shortcut", (_e, c) => cb(c)),
  // registratore audio di sistema
  recStart: (sr, ch) => ipcRenderer.invoke("rec:start", sr, ch),
  recChunk: buf => ipcRenderer.send("rec:chunk", buf),
  recStop: () => ipcRenderer.invoke("rec:stop"),
  // edizione demo / completa
  edition: () => ipcRenderer.invoke("edition:get"),
  buy: () => ipcRenderer.invoke("edition:buy")
});
