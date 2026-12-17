"use strict";
// Elenco di indirizzi su file di testo: una riga per indirizzo, niente doppioni, scrittura immediata.
// Usato dalla cattura dei BaseUrl (baseurl.js) e da quella dei file bulk (bulkurl.js).
const fs = require("fs");
const path = require("path");

function create(file) {
  const seen = new Set();
  let needNl = false, sig = "", checkedAt = 0;

  // "impronta" del file (data di modifica + dimensione): se cambia, qualcuno l'ha toccato da fuori
  function signature() { try { const st = fs.statSync(file); return st.mtimeMs + ":" + st.size; } catch (_) { return "assente"; } }
  function load() {
    seen.clear(); needNl = false; sig = signature(); checkedAt = Date.now();
    try {
      const t = fs.readFileSync(file, "utf8");
      needNl = t.length > 0 && !/\n$/.test(t);          // ultima riga senza a capo (es. crash a metà): la separo
      t.split(/\r?\n/).forEach(l => { l = l.trim(); if (l && l[0] !== "#") seen.add(l); });
    } catch (_) {}
  }
  load();
  // rilegge il file se è cambiato da fuori (cancellato, svuotato, modificato a mano o da un altro programma);
  // il controllo è leggero e al massimo una volta al secondo
  function sync(force) {
    const n = Date.now();
    if (!force && n - checkedAt < 1000) return;
    checkedAt = n;
    if (signature() !== sig) load();
  }

  return {
    has: line => { sync(); return seen.has(line); },
    get count() { sync(); return seen.size; },
    get file() { return file; },
    setFile(f) { file = f; load(); },
    reload() { load(); return seen.size; },       // rilettura forzata (all'accensione/spegnimento dell'interruttore)
    // aggiunge in fondo e forza su disco subito (apre, scrive, fsync, chiude). Se scrivere fallisce lancia l'errore
    // e l'indirizzo NON viene considerato salvato, così al prossimo passaggio ci riprova.
    add(line) {
      sync(true);
      if (seen.has(line)) return false;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const fd = fs.openSync(file, "a");
      try { fs.writeSync(fd, (needNl ? "\n" : "") + line + "\n"); try { fs.fsyncSync(fd); } catch (_) {} needNl = false; }
      finally { fs.closeSync(fd); }
      seen.add(line);
      sig = signature(); checkedAt = Date.now();          // la modifica l'ho fatta io: non rileggere per niente
      return true;
    }
  };
}

// I "frammenti di inizio" dei video a pezzi (init.mp4, init-v1-a1.mp4, init_0.m4s...) non sono file da scaricare:
// sono pezzi dello stesso video, come i segment. Si riconoscono dall'ultimo pezzo del percorso.
const INIT_RE = /^init(?:[-_.][^/]*)?\.(?:mp4|m4s|m4a|m4v|cmfv|cmfa)$/i;
function initFolder(raw) {
  if (typeof raw !== "string" || raw.length > 4000) return null;
  let u; try { u = new URL(raw); } catch (_) { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const segs = u.pathname.split("/").filter(Boolean);
  if (segs.length < 1 || !INIT_RE.test(segs[segs.length - 1])) return null;
  segs.pop();
  return u.origin + "/" + segs.join("/");           // la cartella, senza query: come per i segment
}
const isInit = raw => initFolder(raw) !== null || (typeof raw === "string" && /\/init(?:[-_.][^/?#]*)?\.(?:mp4|m4s|m4a|m4v|cmfv|cmfa)(?:[?#]|$)/i.test(raw));

module.exports = { create, initFolder, isInit };
