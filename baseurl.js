"use strict";
// Cattura passiva dei "BaseUrl" dei video: mentre navigo e avvio le puntate, ascolta le richieste
// di rete (anche dei frame figli) e salva subito su file l'indirizzo della cartella dell'episodio.
//   https://videoserver.loonex.eu/episodi/XYZ/segment12.ts?x=1  ->  https://videoserver.loonex.eu/episodi/XYZ
// Un indirizzo per riga, senza duplicati (anche tra una sessione e l'altra). Ogni riga viene scritta
// e forzata su disco subito: niente buffer che si perde se l'app si chiude di colpo.
const { ipcMain, dialog, shell, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");
const urllog = require("./urllog");

const MARK = "videoserver.loonex.eu/episodi/";            // cosa cercare negli indirizzi
const FILE_EXT = /\.(ts|m3u8|m3u|m4s|mp4|aac|mp3|vtt|webvtt|key|cmfv|cmfa)$/i;
const DECOY = /1-second-blank-video/i;                    // video finto di riempimento: da ignorare

// Dall'indirizzo di una richiesta al BaseUrl della cartella episodio. Restituisce null se non interessa.
function normalize(raw, mark) {
  if (typeof raw !== "string" || raw.length > 4000) return null;
  const m = String(mark || MARK).toLowerCase();
  if (raw.toLowerCase().indexOf(m.split("/")[0]) < 0) return null;
  let u; try { u = new URL(raw); } catch (_) { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (DECOY.test(u.pathname)) return null;
  const segs = u.pathname.split("/").filter(Boolean);
  const last = segs[segs.length - 1] || "";
  if (FILE_EXT.test(last) || /^segment\d+/i.test(last)) segs.pop();      // toglie segmentN.ts / file.m3u8, e la query sparisce da sola
  const full = (u.hostname + "/" + segs.join("/")).toLowerCase();
  const at = full.indexOf(m);
  if (at < 0 || full.length <= at + m.length) return null;              // serve una cartella dopo /episodi/
  return u.origin + "/" + segs.join("/");
}

function create(o) {
  const log = urllog.create(o.file);
  let on = !!o.on, lastErr = 0;
  const mark = o.mark || MARK;

  return {
    normalize: raw => normalize(raw, mark),
    // ritorna { url, n } se ha salvato un BaseUrl nuovo, { error } se non è riuscito a scrivere, altrimenti null
    feed(raw) {
      if (!on) return null;
      const b = normalize(raw, mark) || urllog.initFolder(raw);   // init.mp4 su qualsiasi sito: conta come frammento, si salva la cartella
      if (!b || log.has(b)) return null;
      try { log.add(b); } catch (e) {
        const now = Date.now(); if (now - lastErr < 5000) return null; lastErr = now;
        return { error: String(e && e.message || e) };
      }
      return { url: b, n: log.count };
    },
    setOn(v) { on = !!v; log.reload(); },          // a ogni accensione/spegnimento rilegge il file
    reload() { return log.reload(); },
    setFile(f) { log.setFile(f); },
    state() { return { on, file: log.file, count: log.count }; }
  };
}

function init(opts) {
  const { ses, getCfg, setCfg, getWin, defaultFile } = opts;
  const cfg = getCfg() || {};
  const cap = create({ file: cfg.baseUrlFile || defaultFile, on: cfg.baseUrlOn === true });
  const send = (ch, d) => { try { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, d); } catch (_) {} };

  // onSendHeaders è un evento che nessun altro modulo usa. Se ne può avere uno solo per sessione, quindi
  // altri moduli (bulkurl.js) si agganciano qui con tap() invece di registrarne un secondo.
  const taps = [];
  const handle = d => {
    let r; try { r = cap.feed(d.url); } catch (_) { r = null; }
    if (r) {
      if (r.error) { console.log("[BASEURL] errore di scrittura: " + r.error); send("baseurl", { error: r.error, file: cap.state().file }); }
      else { console.log("[BASEURL] #" + r.n + " salvato: " + r.url); send("baseurl", { url: r.url, n: r.n, file: cap.state().file }); }
    }
    for (const t of taps) { try { t(d); } catch (_) {} }
  };
  ses.webRequest.onSendHeaders(handle);

  ipcMain.handle("bu:get", () => cap.state());
  ipcMain.handle("bu:set", (_e, v) => { cap.setOn(v); setCfg({ baseUrlOn: !!v }); return cap.state(); });
  ipcMain.handle("bu:file", async e => {
    const owner = BrowserWindow.fromWebContents(e.sender) || undefined;
    const r = await dialog.showSaveDialog(owner, {
      title: "File dove salvare i BaseUrl (i nuovi indirizzi vengono aggiunti in fondo, il file non viene cancellato)",
      defaultPath: cap.state().file,
      filters: [{ name: "Testo", extensions: ["txt"] }, { name: "Tutti i file", extensions: ["*"] }]
    });
    if (r.canceled || !r.filePath) return cap.state();
    cap.setFile(r.filePath); setCfg({ baseUrlFile: r.filePath });
    return cap.state();
  });
  ipcMain.handle("bu:reveal", () => {
    const f = cap.state().file;
    try { if (fs.existsSync(f)) shell.showItemInFolder(f); else { fs.mkdirSync(path.dirname(f), { recursive: true }); shell.openPath(path.dirname(f)); } } catch (_) {}
    return true;
  });
  cap.tap = fn => { taps.push(fn); };
  return cap;
}

module.exports = { init, create, normalize, MARK };
