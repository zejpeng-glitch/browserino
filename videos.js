"use strict";
// Modulo video di Browserino: trova i flussi .m3u8/.mp4/.mp3 (rete + scraper della pagina),
// li apre in un player pulito e permette di scaricarli (anche solo l'audio in mp3).
const { net, ipcMain, dialog, BrowserWindow, app, shell } = require("electron");
const path = require("path");
const os = require("os");
const fs = require("fs");
const dl = require("./downloader");
const edition = require("./edition");
const capture = require("./capture");

let guestSes, getWin, isAd;
const states = new Map();     // id scheda (webContents) -> { items, hidden, reqHdr }
const guests = new Map();    // id scheda -> webContents
let activeId = null;         // scheda in primo piano
const playerItems = new Map();
const hdrByWc = new Map();
const playerSessions = new WeakSet();
const learned = new Map();   // host -> variante di intestazioni che ha funzionato
let nextId = 1, nextJob = 1, notifyT = null;
const jobs = new Map(); // id -> { signal, file }

const MIN_FILE = 400e3;      // sotto i 400 KB di solito sono anteprime o pubblicità
const MIN_AUDIO = 150e3;
const AD_PATH = /(^|[\/_.-])(ads?|advert|adserver|preroll|vast|banner|promo)([\/_.-]|\d|$)/i;
const EXT_MEDIA = /\.(m3u8|mp4|m4v|webm|mov|mp3|m4a|aac|ogg|oga|opus|wav|flac)(\?|#|$)/i;
const EXT_AUDIO = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)(\?|#|$)/i;
const DENY_HDR = /^(range|host|content-length|content-type|connection|accept-encoding|if-range|if-none-match|if-modified-since|te|upgrade-insecure-requests|sec-.*)$/i;

// ---- log di debug (pannello 🐞 e file video-debug.log nella cartella dati dell'app) ----
const logLines = [];
let logFile = null;
const p2 = n => String(n).padStart(2, "0");
// dbg() è nel percorso caldo della rete: in memoria subito (serve al pannello 🐞), mentre finestra e file
// ricevono le righe a gruppi, al massimo ogni mezzo secondo, e il file con scrittura asincrona (niente appendFileSync).
let logQ = [], logTimer = null, logChain = Promise.resolve();
const LOG_MS = 500, LOG_Q_MAX = 5000;
function flushLog(sync) {
  clearTimeout(logTimer); logTimer = null;
  if (!logQ.length) return;
  const text = logQ.join("\n"); logQ = [];
  const w = getWin && getWin();
  if (w && !w.isDestroyed()) { try { w.webContents.send("dbg", text); } catch (_) {} } // il pannello aggiunge il testo così com'è, anche su più righe
  if (!logFile) { try { logFile = path.join(app.getPath("userData"), "video-debug.log"); } catch (_) { return; } }
  const f = logFile;
  if (sync) { try { fs.appendFileSync(f, text + "\n"); } catch (_) {} }  // solo in chiusura o prima di mostrare il file
  else logChain = logChain.then(() => fs.promises.appendFile(f, text + "\n")).catch(() => {});
}
function dbg(msg) {
  const t = new Date();
  const line = "[" + p2(t.getHours()) + ":" + p2(t.getMinutes()) + ":" + p2(t.getSeconds()) + "] " + msg;
  logLines.push(line); if (logLines.length > 800) logLines.shift();
  logQ.push(line);
  if (logQ.length >= LOG_Q_MAX) flushLog(false);
  else if (!logTimer) logTimer = setTimeout(() => flushLog(false), LOG_MS);
}

const hostOf = u => { try { return new URL(u).hostname; } catch (_) { return ""; } };
// La chiave di una voce è host + percorso. Su alcuni CDN (es. vixcloud) la playlist master e le sue varianti (video, audio)
// hanno lo stesso percorso e si distinguono solo per type= e rendition=: senza questi due parametri la variante audio
// veniva scambiata per un nuovo link della master e il download prendeva la sola playlist audio (o solo video).
const keyOf = u => { try { const x = new URL(u), t = x.searchParams.get("type"), r = x.searchParams.get("rendition"); return x.host + x.pathname + (t || r ? "#" + (t || "") + "/" + (r || "") : ""); } catch (_) { return u; } };
const S = id => { let st = states.get(id); if (!st) { st = { id, items: new Map(), hidden: new Set(), reqHdr: new Map() }; states.set(id, st); } return st; };
const pageUrl = id => { const w = guests.get(id); return w && !w.isDestroyed() ? w.getURL() : ""; };
const pageTitle = id => { const w = guests.get(id); return w && !w.isDestroyed() ? w.getTitle() : ""; };
const allItems = () => { const a = []; states.forEach(st => st.items.forEach(i => a.push(i))); return a; };

// ---- rete: apre un URL con le intestazioni giuste; se il server risponde 403 prova varianti ----
// Se il server non risponde entro 30 s la richiesta si chiude da sola (errore di rete, che i tentativi sanno gestire):
// prima una richiesta appesa teneva occupato per sempre un posto del probe o un segmento del download.
const TTFB_MS = 30000;
function rawOpen(url, headers, ses) {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, session: ses || guestSes, useSessionCookies: true });
    for (const [k, v] of Object.entries(headers || {})) { try { req.setHeader(k, v); } catch (_) {} }
    let done = false;
    const t = setTimeout(() => { if (done) return; done = true; try { req.abort(); } catch (_) {} reject(new Error("net::ERR_TIMED_OUT")); }, TTFB_MS);
    req.on("response", res => { if (done) return; done = true; clearTimeout(t); resolve({ status: res.statusCode, headers: res.headers, res, abort: () => { try { req.abort(); } catch (_) {} } }); });
    req.on("error", e => { if (done) return; done = true; clearTimeout(t); reject(e); });
    req.end();
  });
}
function variantsOf(h) {
  const ref = h.Referer || h.referer || "";
  let og = ""; try { og = new URL(ref).origin; } catch (_) {}
  const noOrigin = !h.Origin && !h.origin;
  return [
    h,
    Object.assign({}, h, { Range: "bytes=0-" }),
    og && noOrigin ? Object.assign({}, h, { Origin: og }) : null,
    og && noOrigin ? Object.assign({}, h, { Origin: og, Range: "bytes=0-" }) : null
  ].filter(Boolean);
}
// ---- link a tempo: tengo l'ultimo link con scadenza usato dalla pagina per ogni cartella del CDN ----
const lastSearch = new Map(); // host+cartella -> { search, exp }
const dirOf = pn => pn.slice(0, pn.lastIndexOf("/") + 1);
function observe(d) {
  const ex = dl.expiryOf(d.url);
  if (ex == null) return;
  const u = new URL(d.url), k = u.host + dirOf(u.pathname), old = lastSearch.get(k);
  if (old && old.search === u.search) return;
  if (old && old.exp && ex < old.exp) return; // tengo il più recente
  lastSearch.set(k, { search: u.search, exp: ex });
  if (lastSearch.size > 200) lastSearch.delete(lastSearch.keys().next().value);
  dbg("🔑 la pagina usa un link con scadenza alle " + dl.hhmmss(ex) + " su " + u.host);
  wakeWaiters(k, u.search);
}
// Chi aspetta un link nuovo non fa più un controllo al secondo: viene svegliato da observe() nell'istante in cui
// la pagina usa un link più recente (o scade il tempo massimo). Nessun timer per ogni attesa se non quello di scadenza.
const waiters = new Map(); // cartella del CDN -> Set di { accept, done }
function wakeWaiters(k, search) {
  const set = waiters.get(k); if (!set) return;
  for (const w of [...set]) { let ok = false; try { ok = w.accept(search); } catch (_) {} if (ok) w.done(search); }
}
const tokens = {
  latest(url) { try { const u = new URL(url), o = lastSearch.get(u.host + dirOf(u.pathname)); return o ? o.search : null; } catch (_) { return null; } },
  wait(url, ms, accept) {
    return new Promise(resolve => {
      let k; try { const u = new URL(url); k = u.host + dirOf(u.pathname); } catch (_) { return resolve(null); }
      const cur = this.latest(url);
      if (cur && accept(cur)) return resolve(cur);
      let set = waiters.get(k); if (!set) waiters.set(k, set = new Set());
      const w = { accept, t: null, done(s) { clearTimeout(w.t); set.delete(w); if (!set.size && waiters.get(k) === set) waiters.delete(k); resolve(s); } };
      w.t = setTimeout(() => w.done(null), ms);
      set.add(w);
    });
  }
};

// Se una richiesta dà ERR_BLOCKED_BY_CLIENT si prova in ordine: 1) una sessione "pulita" (nessun filtro dell'app),
// 2) una richiesta diretta di Node, che non passa dalla rete di Chromium. Ogni host ricorda quale strada funziona.
const altMode = new Map(); // host -> "clean" | "node"
let cleanSes = null;
const getClean = () => cleanSes || (cleanSes = require("electron").session.fromPartition("bn-clean"));
async function cookieHdr(url, headers) {
  const h = Object.assign({}, headers || {});
  if (!h.Cookie && !h.cookie) { try { const cs = await guestSes.cookies.get({ url }); if (cs.length) h.Cookie = cs.map(c => c.name + "=" + c.value).join("; "); } catch (_) {} }
  return h;
}
// richiesta con il modulo https di Node: stessa forma di risposta di rawOpen ({status, headers, res, abort})
function nodeOpen(url, headers, hops) {
  hops = hops || 0;
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch (e) { return reject(e); }
    const lib = u.protocol === "http:" ? require("http") : require("https");
    const h = Object.assign({ "User-Agent": guestSes.getUserAgent() }, headers || {});
    for (const k of Object.keys(h)) if (/^(host|content-length|connection)$/i.test(k)) delete h[k];
    const req = lib.request(u, { method: "GET", headers: h });
    let done = false;
    const t = setTimeout(() => { if (done) return; done = true; req.destroy(); reject(new Error("net::ERR_TIMED_OUT")); }, TTFB_MS);
    req.on("response", res => {
      if (done) return; done = true; clearTimeout(t);
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 5) {
        res.resume(); return nodeOpen(new URL(res.headers.location, u).href, headers, hops + 1).then(resolve, reject);
      }
      resolve({ status: res.statusCode, headers: res.headers, res, abort: () => { try { req.destroy(); } catch (_) {} } });
    });
    req.on("error", e => { if (done) return; done = true; clearTimeout(t); reject(new Error("net::" + (e.code || e.message))); });
    req.end();
  });
}
async function altOpen(url, headers, mode) {
  const h = await cookieHdr(url, headers);
  return mode === "node" ? nodeOpen(url, h) : rawOpen(url, h, getClean());
}
const isBlocked = e => /ERR_BLOCKED_BY_CLIENT/.test((e && e.message) || "");
async function rawOpenSafe(url, headers) {
  const host = hostOf(url), m = altMode.get(host);
  if (m) return altOpen(url, headers, m);
  try { return await rawOpen(url, headers); }
  catch (e) {
    if (!isBlocked(e)) throw e;
    dbg("🛡 " + host + ": richiesta bloccata (ERR_BLOCKED_BY_CLIENT): provo con una sessione pulita");
    try { const r = await altOpen(url, headers, "clean"); altMode.set(host, "clean"); dbg("✔ " + host + ": con la sessione pulita funziona (stato " + r.status + ")"); return r; }
    catch (e2) {
      if (!isBlocked(e2)) throw e2;
      dbg("🛡 " + host + ": bloccata anche nella sessione pulita: provo con una richiesta diretta (Node)");
      try { const r = await altOpen(url, headers, "node"); altMode.set(host, "node"); dbg("✔ " + host + ": con la richiesta diretta funziona (stato " + r.status + ")"); return r; }
      catch (e3) { dbg("✖ " + host + ": anche la richiesta diretta fallisce: " + ((e3 && e3.message) || e3)); throw e3; }
    }
  }
}
const noLadder = new Map(); // host -> fino a quando non riprovo le varianti (ms)
async function open(url, headers) {
  const host = hostOf(url), vs = variantsOf(headers || {});
  const start = Math.min(learned.get(host) || 0, vs.length - 1);
  let r = await rawOpenSafe(url, vs[start]);
  if ((r.status !== 403 && r.status !== 401) || (noLadder.get(host) || 0) > Date.now() || dl.isExpired(url)) return r;
  dbg("↪ " + r.status + " su " + host + ": provo altre combinazioni di intestazioni");
  for (let i = 0; i < vs.length; i++) {
    if (i === start) continue;
    r.abort();
    r = await rawOpenSafe(url, vs[i]);
    if (r.status < 400) {
      learned.set(host, i);
      dbg("✔ su " + host + " funziona con: " + (Object.keys(vs[i]).filter(k => !(k in vs[0])).join(", ") || "intestazioni base"));
      return r;
    }
  }
  noLadder.set(host, Date.now() + 20000);
  dbg("✖ nessuna combinazione funziona per " + host + " (per 20 s non riprovo, per non peggiorare)");
  return r;
}
function hdrs(it, extra) {
  const h = Object.assign({ Accept: "*/*" }, it.reqHeaders || {});
  if (!h.Referer && it.ref) h.Referer = it.ref;
  return Object.assign(h, extra || {});
}

// ---- elenco ----
// Con molto traffico notify() viene chiamata di continuo. Prima ogni chiamata faceva ripartire il timer
// (quindi l'elenco arrivava solo a traffico fermo); ora il primo cambiamento programma un invio e gli altri
// ci si accodano: al massimo ~4 messaggi al secondo, e nessuno se l'elenco è identico all'ultimo inviato.
const NOTIFY_MS = 250;
let lastSent = "";
function sendList(force) {
  const win = getWin && getWin();
  if (!win || win.isDestroyed()) return;
  const l = list(activeId), k = activeId + "|" + JSON.stringify(l);
  if (!force && k === lastSent) return;
  lastSent = k;
  win.webContents.send("videos", l);
}
function notify() {
  if (notifyT) return; // un invio è già in programma e porterà anche questa modifica
  notifyT = setTimeout(() => { notifyT = null; sendList(false); }, NOTIFY_MS);
}
function list(id) {
  const st = states.get(id);
  if (!st) return [];
  return [...st.items.values()].filter(i => i.ready)
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "hls" ? -1 : b.kind === "hls" ? 1 : 0) || (b.size - a.size))
    .map(i => ({
      id: i.id, kind: i.kind, label: i.label, host: hostOf(i.kind === "mse" ? pageUrl(i.wcId) : i.url), size: i.size, drm: i.drm || "", live: !!i.live, src: i.src,
      isMp3: i.kind === "audio" && /\.mp3(\?|#|$)/i.test(i.url)
    }));
}
function hideKey(st, k) { const it = st.items.get(k); if (it) clearTimeout(it.timer); st.hidden.add(k); if (st.items.delete(k)) notify(); }
// ferma tutto ciò che è in attesa per questa scheda: nuovi tentativi programmati e verifiche in coda
function dropState(st) {
  st.items.forEach(i => clearTimeout(i.timer));
  for (let i = probeQ.length - 1; i >= 0; i--) if (probeQ[i].st === st) { probeQ[i].it.queued = false; probeQ.splice(i, 1); }
}
function reset(id) { const st = S(id); dropState(st); st.items.clear(); st.hidden.clear(); st.reqHdr.clear(); notify(); }

function fmtDur(s) { s = Math.round(s); if (s < 60) return s + " s"; const m = Math.floor(s / 60); return m >= 60 ? Math.floor(m / 60) + "h" + String(m % 60).padStart(2, "0") : m + " min"; }
function fmtSize(n) { return n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + " MB"; }

async function probe(st, it, key, op = open) {
  // Le varianti e i segmenti si nascondono, ma mai la voce che sto verificando: su alcuni CDN (es. vixcloud) la master e le sue
  // varianti hanno lo stesso percorso e cambia solo la query, quindi prima la master nascondeva se stessa e spariva in silenzio.
  const hide = u => { const k = keyOf(u); if (k !== key) hideKey(st, k); };
  if (it.kind === "hls") {
    const p = await dl.probeHls(op, it.url, hdrs(it));
    if (p.type === "master") {
      p.variants.forEach(v => { hide(v.url); if (v.audio) hide(v.audio); });
      const hs = [...new Set(p.variants.map(v => v.height).filter(Boolean))];
      it.label = "HLS · " + (hs.length ? hs[0] + "p · " : "") + p.variants.length + " qualità";
    } else {
      const m = p.media;
      m.segs.forEach(s => hide(s.url));
      if (m.map) hide(m.map.url);
      it.drm = m.drm || ""; it.live = m.live;
      it.label = "HLS · " + (m.live ? "diretta" : m.drm ? "protetto (DRM)" : fmtDur(m.duration));
    }
  } else {
    const r = await op(it.url, hdrs(it, { Range: "bytes=0-1" }));
    r.abort();
    if (r.status !== 200 && r.status !== 206) { const e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
    const ct = dl.h1(r.headers, "content-type");
    if (!/video|audio|mp4|mpeg|octet-stream|webm|ogg/i.test(ct)) throw new Error("non è un media");
    const cr = /\/(\d+)\s*$/.exec(dl.h1(r.headers, "content-range"));
    const size = cr ? +cr[1] : parseInt(dl.h1(r.headers, "content-length"), 10) || 0;
    if (size) it.size = Math.max(it.size, size);
    if (it.size && it.size < (it.kind === "audio" ? MIN_AUDIO : MIN_FILE)) throw new Error("troppo piccolo");
    const m = /\.([a-z0-9]{2,4})(\?|#|$)/i.exec(new URL(it.url).pathname + "#");
    const ext = (m ? m[1] : it.kind === "audio" ? "audio" : "mp4").toUpperCase();
    it.label = (it.kind === "audio" ? "🎵 " : "") + ext + (it.size ? " · " + fmtSize(it.size) : "");
  }
  if (st.items.get(key) !== it) return; // nel frattempo nascosto o sostituito
  it.ready = true; clearTimeout(it.timer);
  dbg("✔ pronto: " + it.label + " · " + it.url);
  notify();
}

// ---- verifiche (probe): poche alla volta, errori distinti, nuovi tentativi con attesa crescente ----
// Prima un errore cancellava la voce senza lasciare traccia: la pagina la richiedeva di nuovo (una playlist live ogni pochi
// secondi) e ripartiva tutto da capo, anche con 4 richieste per la scala di intestazioni. Ora:
//  · "perm"    non è un video / non esiste (404, 410, troppo piccolo): scartato, e non lo riguardo fino al cambio pagina
//  · "soft"    la risposta non era un media (spesso una pagina di blocco): 2 nuovi tentativi, poi scartato
//  · "blocked" 401/403/451 (blocco lato client): 3 nuovi tentativi a 20 s, 90 s, 5 min, poi scartato
//  · "busy"    429 o errore del server: 3 nuovi tentativi · "net": rete caduta o timeout: 4 nuovi tentativi
//  · "expired" link già scaduto: nessun tentativo a vuoto, riparte da solo appena la pagina usa un link più recente
const PROBE_PAR = 3;           // al massimo 3 verifiche di rete insieme: una pagina con 50 anteprime non satura le connessioni
const PROBE_TIMEOUT = 25000;   // una verifica che dura più di così viene chiusa (anche a metà della lettura)
const probeQ = []; let probeBusy = 0;
const statusOf = e => (e && e.status) || +((/^HTTP (\d{3})/.exec((e && e.message) || "") || [])[1]) || 0;
function failClass(e, url) {
  const m = (e && e.message) || "", s = statusOf(e);
  if (s === 404 || s === 410) return "perm";
  if (/troppo piccolo|BYTERANGE/i.test(m)) return "perm";
  if (/non è un media|non è una playlist HLS/.test(m)) return "soft";
  if (s === 401 || s === 403 || s === 451) return dl.isExpired(url) ? "expired" : "blocked";
  if (s === 429 || s >= 500) return "busy";
  return "net"; // timeout, reset, DNS e ogni errore imprevisto: meglio riprovare poche volte che buttare la risorsa
}
const RETRY_MS = { soft: [30e3, 180e3], blocked: [20e3, 90e3, 300e3], busy: [15e3, 60e3, 180e3], net: [5e3, 20e3, 60e3, 180e3] };
const CLS_LABEL = { soft: "risposta che non è un media", blocked: "bloccato dal server", busy: "server occupato", net: "errore di rete" };
function giveUp(st, it, key) {
  clearTimeout(it.timer); it.timer = null;
  if (st.items.get(key) === it) st.items.delete(key);
  st.hidden.add(key); notify();
}
function probeFailed(st, it, key, e) {
  if (st.items.get(key) !== it || it.ready) return;
  const msg = (e && e.message) || String(e), cls = failClass(e, it.url);
  it.failCls = cls;
  if (cls === "perm") { dbg("✖ scartato (" + msg + ") " + it.url); giveUp(st, it, key); return; }
  if (cls === "expired") {
    it.failExp = dl.expiryOf(it.url) || 0;
    dbg("⏳ link già scaduto (" + msg + "): riprovo appena la pagina ne usa uno nuovo · " + it.url);
    return;
  }
  const d = RETRY_MS[cls][it.tries || 0];
  if (d == null) { dbg("✖ rinuncio dopo " + (it.tries || 0) + " nuovi tentativi (" + msg + ") " + it.url); giveUp(st, it, key); return; }
  it.tries = (it.tries || 0) + 1;
  dbg("↻ " + CLS_LABEL[cls] + " (" + msg + "): riprovo tra " + Math.round(d / 1000) + " s · " + it.url);
  clearTimeout(it.timer);
  it.timer = setTimeout(() => { it.timer = null; queueProbe(st, it, key); }, d);
}
function runProbe(st, it, key) {
  const aborts = new Set();
  const op = async (u, h) => { const r = await open(u, h); if (r && r.abort) aborts.add(r.abort); return r; };
  let t;
  const timeout = new Promise((_, rej) => { t = setTimeout(() => { aborts.forEach(f => { try { f(); } catch (_) {} }); rej(new Error("net::ERR_TIMED_OUT")); }, PROBE_TIMEOUT); });
  const p = probe(st, it, key, op); p.catch(() => {}); // se perde la corsa col timeout, il suo errore tardivo non deve restare senza gestore
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}
function queueProbe(st, it, key) {
  if (it.ready || it.queued || it.probing) return;
  it.queued = true; probeQ.push({ st, it, key }); pumpProbes();
}
function pumpProbes() {
  while (probeBusy < PROBE_PAR && probeQ.length) {
    const { st, it, key } = probeQ.shift(); it.queued = false;
    if (st.items.get(key) !== it || it.ready) continue; // nel frattempo nascosto, sostituito o già pronto
    probeBusy++; it.probing = true;
    runProbe(st, it, key).then(() => {}, e => { try { probeFailed(st, it, key, e); } catch (_) {} })
      .then(() => { it.probing = false; probeBusy--; pumpProbes(); });
  }
}

// Pezzi di flusso (segmenti HLS/DASH): non sono mai "il video" e la playlist che li elenca li nasconde già.
// Scartarli subito evita un probe() (cioè una richiesta di rete) per ciascun segmento.
// Le playlist .m3u8 (master o no) non finiscono mai qui: hanno kind "hls", anche se il server le serve con un'altra estensione.
const SEG_EXT = /\.(m4s|ts|m4f|cmfv|cmfa)$/i;
function add(wcId, url, kind, ctx) {
  ctx = ctx || {};
  let pn; try { pn = new URL(url).pathname; } catch (_) { return; }
  if (kind !== "hls" && SEG_EXT.test(pn)) return;
  const st = S(wcId), key = keyOf(url);
  if (st.hidden.has(key) || isAd(hostOf(url)) || AD_PATH.test(pn)) return;
  if (kind === "file" && ctx.size && ctx.size < MIN_FILE) return;
  if (kind === "audio" && ctx.size && ctx.size < MIN_AUDIO) return;
  const old = st.items.get(key);
  if (old) {
    old.url = url; if (st.reqHdr.has(key)) old.reqHeaders = st.reqHdr.get(key);
    // era in attesa di un link non scaduto: ora ne è arrivato uno più recente (massimo 6 volte)
    if (old.failCls === "expired" && !old.ready && !old.probing && !old.queued && !dl.isExpired(url) && (dl.expiryOf(url) || 0) > (old.failExp || 0)) {
      if ((old.tries = (old.tries || 0) + 1) > 6) giveUp(st, old, key);
      else { old.failCls = ""; queueProbe(st, old, key); }
      return;
    }
    if ((ctx.size || 0) > old.size) {
      old.size = ctx.size;
      if (old.ready && old.kind !== "hls") old.label = old.label.replace(/ · .*$/, "") + " · " + fmtSize(old.size);
      notify();
    }
    return;
  }
  const it = {
    id: nextId++, wcId, kind, url, ref: ctx.ref || pageUrl(wcId), reqHeaders: st.reqHdr.get(key) || null,
    src: ctx.src || "rete", size: ctx.size || 0, label: "", ready: false, drm: "", live: false
  };
  st.items.set(key, it);
  dbg("🎬 trovato " + kind + " (" + it.src + ") " + url);
  queueProbe(st, it, key);
}

function sniff(d) {
  if (d.statusCode >= 400) return;
  const wcId = d.webContents ? d.webContents.id : d.webContentsId;
  if (wcId == null) return;
  if (!["media", "xhr", "other", "object"].includes(d.resourceType)) return;
  const ct = dl.h1(d.responseHeaders, "content-type");
  let p = ""; try { p = new URL(d.url).pathname; } catch (_) { return; }
  if (SEG_EXT.test(p) && !/mpegurl/i.test(ct)) return; // segmento .ts/.m4s: scartato prima di qualunque altro lavoro
  let kind = null;
  if (/\.m3u8$/i.test(p) || /mpegurl/i.test(ct)) kind = "hls";
  else if (/\.(mp4|m4v|webm|mov)$/i.test(p) || /^video\/(mp4|webm|x-m4v|quicktime)/i.test(ct)) kind = "file";
  else if (/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i.test(p) || /^audio\/(mpeg|mp3|mp4|x-m4a|aac|ogg|wav|x-wav|flac|opus)/i.test(ct)) kind = "audio";
  if (!kind) return;
  const cr = /\/(\d+)\s*$/.exec(dl.h1(d.responseHeaders, "content-range"));
  const size = cr ? +cr[1] : (d.statusCode === 200 ? parseInt(dl.h1(d.responseHeaders, "content-length"), 10) || 0 : 0);
  add(wcId, d.url, kind, { size, ref: /^https?:/.test(d.referrer || "") ? d.referrer : pageUrl(wcId) });
}

function captureHeaders(d) {
  let p = ""; try { p = new URL(d.url).pathname; } catch (_) { return; }
  if ((d.webContents ? d.webContents.id : d.webContentsId) != null) { try { observe(d); } catch (_) {} }
  if (!EXT_MEDIA.test(p + "#")) return;
  const wcId = d.webContents ? d.webContents.id : d.webContentsId;
  if (wcId == null) return;
  const st = S(wcId), h = {};
  for (const [k, v] of Object.entries(d.requestHeaders || {})) if (!DENY_HDR.test(k)) h[k] = v;
  st.reqHdr.set(keyOf(d.url), h);
  if (st.reqHdr.size > 400) st.reqHdr.delete(st.reqHdr.keys().next().value);
}

function addScraped(wcId, urls) {
  (urls || []).slice(0, 40).forEach(u => {
    if (typeof u !== "string" || !/^https?:/i.test(u)) return;
    try { add(wcId, u, /\.m3u8(\?|#|$)/i.test(u) ? "hls" : EXT_AUDIO.test(u) ? "audio" : "file", { src: "pagina" }); } catch (_) {}
  });
}

// ---- player ----
function ensurePlayerSession(ses) {
  if (playerSessions.has(ses)) return;
  playerSessions.add(ses);
  ses.webRequest.onBeforeSendHeaders((d, cb) => {
    const id = d.webContents ? d.webContents.id : d.webContentsId;
    const c = hdrByWc.get(id), h = d.requestHeaders;
    if (c && /^https?:/.test(d.url)) {
      if (c.Referer) h["Referer"] = c.Referer;
      if (c.Origin) h["Origin"] = c.Origin;
      else if (c.Referer) { try { h["Origin"] = new URL(c.Referer).origin; } catch (_) {} }
      if (hostOf(d.url) === c.__host) { if (c["User-Agent"]) h["User-Agent"] = c["User-Agent"]; if (c.Cookie) h["Cookie"] = c.Cookie; }
    }
    cb({ requestHeaders: h });
  });
}

function niceTitle(it) {
  const t = (it.title || "").replace(/\s*[-–|·].*$/, "").trim();
  return t || hostOf(it.url) || "video";
}

function openPlayer(it) {
  const w = new BrowserWindow({
    width: 1100, height: 660, backgroundColor: "#000", autoHideMenuBar: true, title: "Browserino · Player",
    webPreferences: {
      preload: path.join(__dirname, "player-preload.js"), partition: "browserino-player",
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: false,
      autoplayPolicy: "no-user-gesture-required"
    }
  });
  const wc = w.webContents, id = wc.id;
  ensurePlayerSession(wc.session);
  hdrByWc.set(id, Object.assign({}, it.reqHeaders || {}, { Referer: (it.reqHeaders && it.reqHeaders.Referer) || it.ref, __host: hostOf(it.url) }));
  playerItems.set(id, it);
  w.on("closed", () => { hdrByWc.delete(id); playerItems.delete(id); });
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", e => e.preventDefault());
  w.loadFile(path.join(__dirname, "player.html"), { query: { u: it.url, k: it.kind === "audio" ? "file" : it.kind, t: it.title || "" } });
}

// ---- download ----
const safe = s => String(s).replace(/[<>:"\/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "video";

async function startDownload(it, level, sender, mode) {
  if (!it) return { error: "Video non più disponibile: riaprilo dalla pagina." };
  if (it.drm) return { error: "Protetto da DRM (" + it.drm + "): non lo posso scaricare." };
  if (it.live) return { error: "È una diretta: non è un file scaricabile." };
  const mp3 = mode === "mp3";
  const owner = BrowserWindow.fromWebContents(sender) || getWin();
  const m = /\.(mp4|webm|m4v|mov|mp3|m4a|aac|ogg|oga|opus|wav|flac)(\?|#|$)/i.exec(new URL(it.url).pathname + "#");
  const ext = mp3 ? "mp3" : it.kind === "hls" ? "mp4" : (m ? m[1].toLowerCase() : it.kind === "audio" ? "mp3" : "mp4");
  const r = await dialog.showSaveDialog(owner, {
    defaultPath: path.join(app.getPath("downloads"), safe(it.title || hostOf(it.url)) + "." + ext),
    filters: [{ name: mp3 ? "Audio MP3" : it.kind === "audio" ? "Audio" : "Video", extensions: [ext] }]
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  const id = nextJob++, name = path.basename(r.filePath);
  const signal = { aborted: false, paused: false, aborts: new Set() };
  jobs.set(id, { signal, file: r.filePath });
  const send = x => { if (!sender.isDestroyed()) sender.send("vid:dl", Object.assign({ id, name }, x)); };
  const ex = dl.expiryOf(it.url), left = ex ? Math.round((ex - Date.now()) / 1000) : null;
  send({ boostable: it.kind === "hls", pct: 0, text: edition.demo ? "DEMO: salvo l'" + Math.round(edition.fraction * 100) + "% del video" : left != null && left < 900 ? "⚠ link a tempo (" + Math.max(left, 0) + " s): lascia il video in riproduzione nella scheda" : "parto" });
  if (left != null) dbg("⏱ il link scade " + (left > 0 ? "tra " + left + " s" : "già " + (-left) + " s fa") + " (alle " + dl.hhmmss(ex) + "): se serve, ne prendo uno nuovo dalla pagina");
  dbg("⬇ download #" + id + " " + (mp3 ? "MP3" : it.kind) + " → " + r.filePath + "\n    sorgente: " + it.url + "\n    pagina: " + (it.ref || "-") + "\n    intestazioni: " + JSON.stringify(dl.maskH(hdrs(it))));
  (async () => {
    try {
      const o = { open, url: it.url, headers: hdrs(it), outPath: r.filePath, onProgress: send, fraction: edition.fraction, signal };
      let res;
      if (mp3) res = await dl.downloadAudio(Object.assign(o, { tokens, kind: it.kind, pick: level || null, tmpBase: path.join(os.tmpdir(), "browserino-" + Date.now() + "-" + id) }));
      else if (it.kind === "hls") res = await dl.downloadHls(Object.assign(o, { tokens, pick: level || null }));
      else res = await dl.downloadDirect(o);
      dbg("✅ download #" + id + " finito: " + res.file + (res.note ? " · " + res.note : ""));
      const jb = jobs.get(id); if (jb) jb.file = res.file;
      send({ done: true, pct: 100, file: res.file, name: path.basename(res.file), note: res.note });
      shell.showItemInFolder(res.file);
    } catch (e) {
      if (signal.aborted) { dbg("⛔ download #" + id + " annullato da te"); send({ canceled: true }); }
      else { dbg("❌ download #" + id + " fallito: " + (e.message || e)); send({ error: (e.message || String(e)) + " (vedi 🐞 Log)" }); }
    }
  })();
  return { started: true, id };
}

function init(opts) {
  guestSes = opts.guestSes; getWin = opts.getWin; isAd = opts.isAd;
  dl.setLogger(dbg);
  if (dl.warmFfmpeg) dl.warmFfmpeg().catch(() => {}); // cerca ffmpeg senza fermare la finestra (prima lo faceva a fine download, in modo bloccante)
  capture.registerEarly(guestSes, app.getPath("userData"), dbg);
  try { logFile = path.join(app.getPath("userData"), "video-debug.log"); fs.writeFileSync(logFile, ""); } catch (_) {}
  ipcMain.handle("dbg:get", () => logLines.slice(-400).join("\n"));
  ipcMain.handle("dbg:open", () => { flushLog(true); if (logFile) shell.showItemInFolder(logFile); return logFile; });
  app.on("before-quit", () => flushLog(true));
  guestSes.webRequest.onBeforeSendHeaders((d, cb) => { try { captureHeaders(d); } catch (_) {} cb({}); });
  guestSes.webRequest.onHeadersReceived((d, cb) => { try { sniff(d); } catch (_) {} cb({}); });
  const byId = id => allItems().find(x => x.id === id);
  ipcMain.handle("vid:list", () => list(activeId));
  ipcMain.handle("vid:active", (_e, id) => { activeId = id == null ? null : id; clearTimeout(notifyT); notifyT = null; sendList(true); });
  // 🧹 svuota l'elenco della scheda attiva. Le voci tolte restano nascoste fino al cambio pagina, così la pagina
  // che richiede ancora lo stesso link non le rimette subito; la cattura MSE della pagina resta.
  ipcMain.handle("vid:clear", () => {
    const st = activeId == null ? null : states.get(activeId);
    if (!st) return 0;
    let n = 0;
    for (const [k, it] of [...st.items]) {
      if (it.kind === "mse") continue;
      clearTimeout(it.timer);
      for (let i = probeQ.length - 1; i >= 0; i--) if (probeQ[i].it === it) { it.queued = false; probeQ.splice(i, 1); }
      st.items.delete(k); st.hidden.add(k); n++;
    }
    clearTimeout(notifyT); notifyT = null; sendList(true);
    return n;
  });
  ipcMain.handle("vid:play", (_e, id) => {
    const it = byId(id);
    if (it) openPlayer(Object.assign({}, it, { title: niceTitle({ title: pageTitle(it.wcId), url: it.url }) }));
  });
  ipcMain.handle("vid:dl", (e, id, mode) => {
    const it = byId(id);
    return startDownload(it && Object.assign({}, it, { title: pageTitle(it.wcId) }), null, e.sender, mode);
  });
  // pausa / riprendi / annulla / mostra nella cartella, per ogni download
  ipcMain.handle("vid:ctl", (_e, id, action) => {
    const j = jobs.get(id); if (!j) return false;
    if (/^boost:/.test(action)) { if (j.signal.setBoost) j.signal.setBoost(action === "boost:1"); return true; }
    if (j.cap && (action === "save" || action === "cancel" || /^speed:/.test(action))) {
      if (action === "save") j.cap.save(); else if (action === "cancel") j.cap.cancel(); else j.cap.speed(action.slice(6));
      return true;
    }
    if (action === "pause") { j.signal.paused = true; dbg("⏸ download #" + id + " in pausa"); }
    else if (action === "resume") { j.signal.paused = false; dbg("▶ download #" + id + " riparte"); }
    else if (action === "cancel") {
      j.signal.aborted = true; j.signal.paused = false;
      j.signal.aborts.forEach(f => { try { f(); } catch (_) {} });
    }
    else if (action === "show") { if (j.file) shell.showItemInFolder(j.file); }
    else if (action === "remove") jobs.delete(id);
    return true;
  });
  // cattura dal player della pagina (quando non c'è un link da scaricare)
  ipcMain.handle("vid:capture", async (e, id) => {
    const it = byId(id);
    if (!it || it.kind !== "mse") return { error: "Elemento non trovato" };
    const wc = guests.get(it.wcId);
    if (!wc || wc.isDestroyed()) return { error: "La scheda non c'è più" };
    const sender = e.sender, jid = nextJob++, title = niceTitle({ title: pageTitle(it.wcId), url: pageUrl(it.wcId) });
    const send = x => { if (!sender.isDestroyed()) sender.send("vid:dl", Object.assign({ id: jid, name: "Cattura: " + title }, x)); };
    jobs.set(jid, { signal: { aborted: false, paused: false, aborts: new Set() }, file: null, cap: null });
    const r = await capture.start({
      wc, send, dbg, title, outDir: app.getPath("downloads"), demoSecs: edition.demo ? edition.recSecs : 0,
      onFile: f => { const j = jobs.get(jid); if (j) j.file = f; shell.showItemInFolder(f); }
    });
    if (r.error) { jobs.delete(jid); return { error: r.error }; }
    jobs.get(jid).cap = r;
    return { started: true, id: jid };
  });
  ipcMain.handle("vid:dl-player", (e, level, mode) => startDownload(playerItems.get(e.sender.id), level, e.sender, mode));
}

// il player della pagina usa MSE: offro la cattura anche se non c'è nessun link da scaricare
function noteMse(wcId, mime) {
  const st = S(wcId);
  if (st.items.has("mse") || st.hidden.has("mse")) return;
  st.items.set("mse", { id: nextId++, wcId, kind: "mse", url: "mse://" + wcId, ref: pageUrl(wcId), src: "player", size: 0,
    label: "▶ Player della pagina · cattura mentre guardi", ready: true, drm: "", live: false });
  dbg("🎞 il player della pagina usa MSE (" + mime + "): cattura disponibile");
  notify();
}

function onGuest(wc) {
  const id = wc.id;
  guests.set(id, wc);
  wc.on("did-navigate", () => reset(id));
  capture.install(wc);
  wc.on("destroyed", () => { guests.delete(id); const st = states.get(id); if (st) dropState(st); states.delete(id); if (activeId === id) activeId = null; });
}

// dopo uno svuotamento della sessione: dimentico le intestazioni "che funzionavano" per ogni sito e i blocchi temporanei
function forgetNetwork() { learned.clear(); noLadder.clear(); }

module.exports = { init, onGuest, addScraped, noteMse, forgetNetwork, _open: open, _tokens: tokens, _observe: observe, _stats: () => ({ busy: probeBusy, queued: probeQ.length }) };
