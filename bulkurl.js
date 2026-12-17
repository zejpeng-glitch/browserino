"use strict";
// Cattura dei "file bulk": indirizzi diretti di archivi, media e documenti che passano mentre navigo
// (risorse caricate, download avviati, risposte con intestazioni di download). Va su un file suo
// (bulk_urls_log.txt), separato da quello dei BaseUrl degli episodi, con scrittura immediata.
//
// Cosa conta come "bulk" lo decide il file di configurazione bulk_config.json (si modifica a mano e si
// ricarica da solo entro pochi secondi, senza toccare il codice):
//   estensioni  elenco di estensioni da salvare (aggiungi "png" per includere anche le immagini)
//   escludi     estensioni mai salvate quando il riconoscimento viene da intestazioni/pattern (non da "estensioni")
//   domini      se non è vuoto, salva solo i file di questi siti (e dei loro sottodomini)
//   pattern     espressioni regolari (testo) confrontate con l'indirizzo intero: se combacia, è bulk
//   rimuoviQuery  true = toglie il "?..." dall'indirizzo prima di salvare e confrontare (utile se i token cambiano ogni volta)
//   daDownloadAvviati  salva anche i download avviati davvero (clic su un link di download, qualunque estensione)
//   daIntestazioni     salva anche le risposte con Content-Disposition: attachment o tipo archivio/binario grande
//   sogliaMB    sotto questa dimensione i tipi "generici" delle intestazioni vengono ignorati
//   riconosciFilename  true = un indirizzo con ?filename=nome.mp4 (o &filename=...) conta come file anche se il percorso non ha estensione
//   api         endpoint "generatori di link" (es. /api/episodes/123/downloads), senza estensione e con query: finiscono nello
//               stesso file dei bulk (bulk_urls_log.txt), una riga per indirizzo. Dentro: pattern (regex), domini, rimuoviQuery.
//               L'interruttore acceso/spento sta nel menu del pulsante 📦 (clic destro).
const { ipcMain, dialog, shell, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");
const urllog = require("./urllog");

const EPISODE_MARK = "videoserver.loonex.eu/episodi/";   // questi indirizzi sono dei BaseUrl, non dei file bulk

const DEFAULT_CONF = {
  _aiuto: [
    "Modifica questo file e salva: Browserino lo rilegge da solo (o dal menu: Ricarica configurazione).",
    "estensioni: tipi di file da salvare. Aggiungine o toglinine (senza punto, minuscolo).",
    "escludi: tipi che non vuoi mai quando il riconoscimento arriva da intestazioni o pattern.",
    "domini: vuoto = tutti i siti. Con valori (es. [\"example.org\"]) salva solo quei siti e i loro sottodomini.",
    "pattern: espressioni regolari sull'indirizzo intero, es. \"/download/\\\\d+\".",
    "rimuoviQuery: true toglie il ?... dagli indirizzi (utile se i token cambiano ad ogni richiesta).",
    "daDownloadAvviati / daIntestazioni: true/false. sogliaMB: sotto questa dimensione i tipi generici si ignorano.",
    "riconosciFilename: true = salva anche gli indirizzi con ?filename=nome.estensione.",
    "api.pattern: espressioni regolari per gli endpoint che generano i link (vanno nello stesso file dei bulk). api.domini: come sopra, vuoto = tutti."
  ],
  estensioni: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz",
    "mp4", "mkv", "avi", "mov", "webm", "mp3", "wav", "flac", "m4a", "ogg", "opus",
    "pdf", "epub", "cbz", "cbr", "iso", "exe", "msi", "dmg", "apk"],
  escludi: ["css", "js", "mjs", "map", "svg", "woff", "woff2", "ttf", "otf", "eot",
    "png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "bmp", "json", "html", "htm", "php", "txt", "xml", "wasm", "ts", "m4s", "m3u8"],
  domini: [],
  pattern: [],
  rimuoviQuery: false,
  daDownloadAvviati: true,
  daIntestazioni: true,
  sogliaMB: 1,
  riconosciFilename: true,
  api: {
    pattern: ["/api/episodes/\\d+/downloads", "/api/.*/downloads"],
    domini: [],
    rimuoviQuery: false
  }
};

// tipi MIME che nelle intestazioni indicano un file vero (oltre al Content-Disposition)
const TYPE_ARCHIVE = /^(application\/(zip|x-zip-compressed|x-rar-compressed|vnd\.rar|x-7z-compressed|x-tar|gzip|x-gzip|x-bzip2|x-xz|epub\+zip|pdf|x-iso9660-image|x-msdownload|x-msdos-program|vnd\.microsoft\.portable-executable|vnd\.android\.package-archive|x-cbz|x-cbr|x-apple-diskimage)|audio\/(mpeg|wav|x-wav|flac|x-flac|mp4|ogg))$/i;
const TYPE_VIDEO = /^video\/(mp4|x-matroska|webm|x-msvideo|quicktime)$/i;          // non video/mp2t: sono i pezzetti HLS
const TYPE_GENERIC = /^application\/octet-stream$/i;

function extOf(u) {
  const seg = (u.pathname.split("/").pop() || "");
  let s = seg; try { s = decodeURIComponent(seg); } catch (_) {}
  const m = /\.([a-z0-9]{1,8})$/i.exec(s);
  return m ? m[1].toLowerCase() : "";
}

// Parte "api" della configurazione: espressioni regolari, filtro per sito, query sì/no.
function compileApi(raw) {
  const a = Object.assign({}, DEFAULT_CONF.api, raw && typeof raw === "object" ? raw : {});
  const pats = [];
  (Array.isArray(a.pattern) ? a.pattern : []).forEach(p => { try { pats.push(new RegExp(String(p), "i")); } catch (_) {} });
  const doms = (Array.isArray(a.domini) ? a.domini : []).map(x => String(x).trim().toLowerCase()).filter(Boolean).map(d => d.replace(/^\*?\.?/, ""));
  return { patterns: pats, domains: doms, stripQuery: a.rimuoviQuery === true };
}

// Legge la configurazione: unisce i valori dell'utente ai predefiniti e prepara insiemi/regex pronti all'uso.
function compileConf(raw) {
  const c = Object.assign({}, DEFAULT_CONF, raw && typeof raw === "object" ? raw : {});
  const list = v => (Array.isArray(v) ? v : []).map(x => String(x).trim().toLowerCase().replace(/^\./, "")).filter(Boolean);
  const pats = [];
  (Array.isArray(c.pattern) ? c.pattern : []).forEach(p => { try { pats.push(new RegExp(String(p), "i")); } catch (_) {} });
  return {
    ext: new Set(list(c.estensioni)), excl: new Set(list(c.escludi)),
    domains: list(c.domini).map(d => d.replace(/^\*?\.?/, "")), patterns: pats,
    stripQuery: c.rimuoviQuery === true, fromDl: c.daDownloadAvviati !== false, fromHdr: c.daIntestazioni !== false,
    minBytes: Math.max(0, Number(c.sogliaMB) || 0) * 1048576,
    byFilename: c.riconosciFilename !== false,
    api: compileApi(c.api)
  };
}

// Indirizzo ripulito in modo coerente: senza #frammento, schema/host in minuscolo, porte standard tolte (lo fa URL),
// query tolta solo se richiesto. Null se non è http(s) o se è un BaseUrl di episodio.
function normalizeUrl(raw, conf) {
  if (typeof raw !== "string" || raw.length > 4000) return null;
  let u; try { u = new URL(raw); } catch (_) { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if ((u.hostname + u.pathname).toLowerCase().includes(EPISODE_MARK)) return null;
  if (urllog.isInit(raw)) return null;                    // init.mp4 e simili: frammenti, vanno nel log dei BaseUrl, non tra i bulk
  if (conf.domains.length) {
    const h = u.hostname.toLowerCase();
    if (!conf.domains.some(d => h === d || h.endsWith("." + d))) return null;
  }
  u.hash = ""; u.username = ""; u.password = "";
  if (conf.stripQuery) u.search = "";
  return u.href;
}

// Riconoscimento dall'indirizzo da solo (richieste normali): estensione in elenco, oppure pattern.
function classifyUrl(raw, conf) {
  const href = normalizeUrl(raw, conf); if (!href) return null;
  const u = new URL(href);
  if (conf.ext.has(extOf(u))) return href;
  if (conf.byFilename) {                       // CDN con il nome del file nella query: ...?token=..&filename=Episodio.mp4
    const fn = u.searchParams.get("filename");
    const m = fn && /\.([a-z0-9]{1,8})$/i.exec(fn);
    if (m && conf.ext.has(m[1].toLowerCase())) return href;
  }
  if (conf.patterns.some(r => r.test(href))) return href;
  return null;
}

// Endpoint API che generano i link di download (nessuna estensione, di solito con query): conta solo il pattern.
function classifyApi(raw, conf) {
  if (!conf.api.patterns.length) return null;
  const href = normalizeUrl(raw, conf.api); if (!href) return null;
  return conf.api.patterns.some(r => r.test(href)) ? href : null;
}

// Riconoscimento dalle intestazioni della risposta (anche senza estensione nell'indirizzo).
function classifyHeaders(raw, status, headers, conf) {
  if (!conf.fromHdr || !headers || (status !== 200 && status !== 206)) return null;
  const get = k => { for (const n in headers) if (n.toLowerCase() === k) { const v = headers[n]; return Array.isArray(v) ? String(v[0]) : String(v); } return ""; };
  const href = normalizeUrl(raw, conf); if (!href) return null;
  const ext = extOf(new URL(href));
  if (conf.excl.has(ext) && !conf.ext.has(ext)) return null;
  const cd = get("content-disposition");
  if (/^\s*attachment/i.test(cd)) return href;
  const type = get("content-type").split(";")[0].trim();
  let size = Number(get("content-length")) || 0;
  const cr = /\/(\d+)\s*$/.exec(get("content-range")); if (cr) size = Number(cr[1]);   // 206: la dimensione vera è dopo la "/"
  if (TYPE_ARCHIVE.test(type) || TYPE_VIDEO.test(type)) return size === 0 || size >= Math.min(conf.minBytes, 262144) ? href : null;
  if (TYPE_GENERIC.test(type) && size >= conf.minBytes && conf.minBytes > 0) return href;
  return null;
}

function create(o) {
  const log = urllog.create(o.file);
  const apiLog = log;                       // le API vanno nello stesso file (e nella stessa lista senza doppioni) dei bulk
  const confFile = o.confFile;
  let on = !!o.on, apiOn = o.apiOn !== false, conf = compileConf(null), confMtime = -1, lastCheck = 0, lastErr = 0, lastApiErr = 0, confError = "";

  // crea il file di configurazione la prima volta, poi lo rilegge quando cambia (controllo al massimo ogni 3 s)
  function loadConf(force) {
    if (!confFile) return;
    const now = Date.now(); if (!force && now - lastCheck < 3000) return; lastCheck = now;
    try {
      if (!fs.existsSync(confFile)) { fs.mkdirSync(path.dirname(confFile), { recursive: true }); fs.writeFileSync(confFile, JSON.stringify(DEFAULT_CONF, null, 2) + "\n"); }
      const st = fs.statSync(confFile); if (!force && st.mtimeMs === confMtime) return;
      conf = compileConf(JSON.parse(fs.readFileSync(confFile, "utf8"))); confMtime = st.mtimeMs; confError = "";
    } catch (e) { confError = String(e && e.message || e); }       // file rotto: resto con l'ultima configurazione buona
  }
  loadConf(true);

  function save(href, kind) {
    if (!href || log.has(href)) return null;
    try { log.add(href); } catch (e) {
      const t = Date.now(); if (t - lastErr < 5000) return null; lastErr = t;
      return { error: String(e && e.message || e) };
    }
    return { url: href, n: log.count, kind };
  }
  function saveApi(href) {
    if (!href || apiLog.has(href)) return null;
    try { apiLog.add(href); } catch (e) {
      const t = Date.now(); if (t - lastApiErr < 5000) return null; lastApiErr = t;
      return { error: String(e && e.message || e), kind: "api" };
    }
    return { url: href, n: apiLog.count, kind: "api" };
  }

  return {
    // d = dettagli di una richiesta in partenza: { url }. Prima l'API (log a parte), poi i file (log bulk)
    onRequest(d) {
      if (!on && !apiOn) return null;
      loadConf();
      if (apiOn) { const h = classifyApi(d.url, conf); if (h) return saveApi(h); }
      if (!on) return null;
      return save(classifyUrl(d.url, conf), "risorsa");
    },
    // d = dettagli di una risposta iniziata: { url, statusCode, responseHeaders }
    onResponse(d) { if (!on) return null; loadConf(); return save(classifyHeaders(d.url, d.statusCode, d.responseHeaders, conf), "intestazioni"); },
    // download avviato davvero (qualunque estensione), purché non sia un BaseUrl di episodio
    onDownload(url) { if (!on) return null; loadConf(); if (!conf.fromDl) return null; return save(normalizeUrl(url, conf), "download"); },
    setOn(v) { on = !!v; log.reload(); },          // a ogni accensione/spegnimento rilegge il file
    setApiOn(v) { apiOn = !!v; log.reload(); },
    setFile(f) { log.setFile(f); },
    reloadConf() { loadConf(true); return { error: confError }; },
    state() { return { on, file: log.file, count: log.count, confFile, confError, apiOn, apiFile: log.file, apiCount: log.count }; }
  };
}

function init(opts) {
  const { ses, tap, getCfg, setCfg, getWin, defaultFile, confFile } = opts;
  const cfg = getCfg() || {};
  const cap = create({ file: cfg.bulkFile || defaultFile, confFile, on: cfg.bulkOn === true, apiOn: cfg.apiOn !== false });
  const send = (ch, d) => { try { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, d); } catch (_) {} };
  const report = r => {
    if (!r) return;
    const tag = r.kind === "api" ? "[API DOWNLOAD]" : "[BULK FILE]";
    const f = cap.state().file;
    if (r.error) { console.log(tag + " errore di scrittura: " + r.error); send("bulkurl", { error: r.error, kind: r.kind, file: f }); return; }
    console.log(tag + " #" + r.n + " (" + r.kind + ") " + r.url);
    send("bulkurl", { url: r.url, n: r.n, kind: r.kind, file: f });
  };

  // richieste normali: arrivano dall'unico ascoltatore onSendHeaders, che sta in baseurl.js
  if (typeof tap === "function") tap(d => { try { report(cap.onRequest(d)); } catch (_) {} });
  // intestazioni di risposta (evento libero, nessun altro modulo lo usa)
  ses.webRequest.onResponseStarted(d => { try { report(cap.onResponse(d)); } catch (_) {} });
  // download avviati: affianca l'ascoltatore di filedl.js senza toccare il download
  ses.on("will-download", (_e, item) => { try { report(cap.onDownload(item.getURL())); } catch (_) {} });

  ipcMain.handle("bk:get", () => cap.state());
  ipcMain.handle("bk:set", (_e, v) => { cap.setOn(v); setCfg({ bulkOn: !!v }); return cap.state(); });
  ipcMain.handle("bk:file", async e => {
    const owner = BrowserWindow.fromWebContents(e.sender) || undefined;
    const r = await dialog.showSaveDialog(owner, {
      title: "File dove salvare gli indirizzi dei file bulk (i nuovi indirizzi vengono aggiunti in fondo, il file non viene cancellato)",
      defaultPath: cap.state().file,
      filters: [{ name: "Testo", extensions: ["txt"] }, { name: "Tutti i file", extensions: ["*"] }]
    });
    if (r.canceled || !r.filePath) return cap.state();
    cap.setFile(r.filePath); setCfg({ bulkFile: r.filePath });
    return cap.state();
  });
  ipcMain.handle("bk:api", (_e, v) => { cap.setApiOn(v); setCfg({ apiOn: !!v }); return cap.state(); });
  ipcMain.handle("bk:reveal", () => {
    const f = cap.state().file;
    try { if (fs.existsSync(f)) shell.showItemInFolder(f); else { fs.mkdirSync(path.dirname(f), { recursive: true }); shell.openPath(path.dirname(f)); } } catch (_) {}
    return true;
  });
  ipcMain.handle("bk:conf", async () => { cap.reloadConf(); const r = await shell.openPath(confFile); return { error: r || "" }; });
  ipcMain.handle("bk:reload", () => cap.reloadConf());
  return cap;
}

module.exports = { init, create, compileConf, normalizeUrl, classifyUrl, classifyApi, classifyHeaders, DEFAULT_CONF };
