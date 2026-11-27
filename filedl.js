"use strict";
// Download "normali" (file cliccati nelle pagine: zip, pdf, exe, immagini...).
// Salvano da soli nella cartella Download e compaiono nel pannello ⬇ con progresso, pausa, annulla.
// (I download dei VIDEO restano gestiti da videos.js e compaiono nello stesso pannello.)
const { app, shell, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");

// file che non apro con un clic: si può solo "mostrare nella cartella"
const RISKY = /\.(exe|msi|bat|cmd|com|scr|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|jar|lnk|reg|dll|pif|hta|cpl|msc|app|command|sh|pkg|dmg|appimage|deb|rpm|apk)$/i;
const KEEP = 200;

function safeName(n) {
  n = path.basename(String(n || "")).replace(/[<>:"\/\\|?*\x00-\x1f]/g, "_").replace(/^[\s.]+|[\s.]+$/g, "");
  return n.slice(0, 150) || "download";
}
// se "a.zip" esiste già: "a (1).zip", "a (2).zip"...
function uniquePath(dir, name, exists) {
  exists = exists || fs.existsSync;
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name), i = 0;
  while (exists(p)) { i++; p = path.join(dir, base + " (" + i + ")" + ext); }
  return p;
}

function init({ ses, getWin, dataDir }) {
  const file = path.join(dataDir, "downloads.json");
  const items = [];          // più recente per ultimo
  const live = new Map();    // id -> DownloadItem di Electron
  const lastPush = new Map();
  let seq = Date.now();
  try {
    const x = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(x)) x.forEach(r => { if (r && r.id && r.path) items.push(r); });
  } catch (_) {}

  function persist() {
    try {
      const fin = items.filter(r => r.state === "done" || r.state === "err" || r.state === "canceled").slice(-KEEP);
      fs.writeFileSync(file, JSON.stringify(fin));
    } catch (_) {}
  }
  function push(r, force) {
    const now = Date.now();
    if (!force && now - (lastPush.get(r.id) || 0) < 300) return;
    lastPush.set(r.id, now);
    const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send("files:dl", r);
  }
  const find = id => items.find(r => r.id === id);

  ses.on("will-download", (_e, item) => {
    const dir = app.getPath("downloads");
    const name = safeName(item.getFilename());
    let full;
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    full = uniquePath(dir, name);
    item.setSavePath(full); // niente finestra "salva con nome": parte subito
    const id = "f" + (++seq);
    const r = { id, name: path.basename(full), path: full, url: item.getURL(), total: item.getTotalBytes(), got: 0, state: "run", speed: 0, start: Date.now(), end: 0, risky: RISKY.test(full), err: "" };
    items.push(r); live.set(id, item);
    let tPrev = Date.now(), bPrev = 0;
    push(r, true);

    item.on("updated", (_ev, state) => {
      r.got = item.getReceivedBytes(); r.total = item.getTotalBytes();
      const now = Date.now(), dt = (now - tPrev) / 1000;
      if (dt >= 0.5) { const s = (r.got - bPrev) / dt; r.speed = r.speed ? r.speed * 0.6 + s * 0.4 : s; tPrev = now; bPrev = r.got; }
      if (state === "interrupted") { r.state = item.canResume() ? "paused" : "err"; r.err = item.canResume() ? "interrotto: premi ▶ per riprendere" : "interrotto"; r.speed = 0; push(r, true); return; }
      r.state = item.isPaused() ? "paused" : "run"; r.err = ""; if (r.state === "paused") r.speed = 0;
      push(r);
    });
    item.once("done", (_ev, state) => {
      live.delete(id);
      r.got = item.getReceivedBytes() || r.got; r.total = item.getTotalBytes() || r.total;
      r.end = Date.now(); r.speed = 0;
      if (state === "completed") r.state = "done";
      else if (state === "cancelled") r.state = "canceled";
      else { r.state = "err"; r.err = "download non riuscito"; }
      persist(); push(r, true);
    });
  });

  ipcMain.handle("files:list", () => items.map(r => Object.assign({}, r, { gone: r.state === "done" && !fs.existsSync(r.path) })));
  ipcMain.handle("files:ctl", (_e, id, action) => {
    if (action === "folder") { shell.openPath(app.getPath("downloads")); return true; }
    if (action === "clear") {
      for (let i = items.length - 1; i >= 0; i--) if (!live.has(items[i].id)) items.splice(i, 1);
      persist(); return true;
    }
    const r = find(id), it = live.get(id);
    if (!r) return false;
    switch (action) {
      case "pause": if (it && !it.isPaused()) { it.pause(); r.state = "paused"; r.speed = 0; push(r, true); } break;
      case "resume": if (it && it.canResume()) { it.resume(); r.state = "run"; r.err = ""; push(r, true); } break;
      case "cancel": if (it) it.cancel(); break;
      case "open": if (r.state === "done" && !r.risky && fs.existsSync(r.path)) shell.openPath(r.path); break;
      case "show": if (fs.existsSync(r.path)) shell.showItemInFolder(r.path); else shell.openPath(path.dirname(r.path)); break;
      case "remove":
        if (it) it.cancel();
        items.splice(items.indexOf(r), 1); persist(); break;
    }
    return true;
  });
}

module.exports = { init, safeName, uniquePath, RISKY };
