"use strict";
// Cronologia: elenco delle pagine visitate, salvato in userData/history.json.
// Si registra solo http/https. Ogni voce: { u: indirizzo, t: titolo, ts: ora in ms }.
const { ipcMain, app } = require("electron");
const path = require("path");
const fs = require("fs");

const MAX = 5000;          // voci conservate
const SAME_MS = 5 * 60e3;  // stessa pagina di fila entro 5 minuti = una voce sola

function create(file) {
  let h = [], timer = null;
  try { const x = JSON.parse(fs.readFileSync(file, "utf8")); if (Array.isArray(x)) h = x.filter(e => e && typeof e.u === "string" && typeof e.ts === "number"); } catch (_) {}

  function write() {
    clearTimeout(timer); timer = null;
    try { const tmp = file + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(h)); fs.renameSync(tmp, file); } catch (_) {}
  }
  function later() { if (!timer) timer = setTimeout(write, 1500); }

  return {
    flush: write,
    add(u, t, now) {
      if (typeof u !== "string" || u.length > 2000 || !/^https?:\/\//i.test(u)) return false;
      now = now || Date.now();
      const last = h[h.length - 1];
      if (last && last.u === u && now - last.ts < SAME_MS) { if (t && !last.t) last.t = String(t).slice(0, 300); later(); return true; }
      h.push({ u, t: String(t || "").slice(0, 300), ts: now });
      if (h.length > MAX) h.splice(0, h.length - MAX);
      later(); return true;
    },
    // il titolo arriva dopo l'indirizzo: lo metto sulla voce più recente con quell'indirizzo
    title(u, t) {
      if (typeof u !== "string" || !t) return;
      for (let i = h.length - 1, n = 0; i >= 0 && n < 30; i--, n++) {
        if (h[i].u === u) { h[i].t = String(t).slice(0, 300); later(); return; }
      }
    },
    list(q, limit) {
      const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
      const out = [];
      for (let i = h.length - 1; i >= 0 && out.length < (limit || 400); i--) {
        const e = h[i];
        if (words.length) { const s = (e.t + " " + e.u).toLowerCase(); if (!words.every(w => s.includes(w))) continue; }
        out.push(e);
      }
      return out;
    },
    del(ts, u) { const n = h.length; h = h.filter(e => !(e.ts === ts && e.u === u)); if (h.length !== n) later(); return n - h.length; },
    // range: "all" | "hour" | "today"
    clear(range, now) {
      now = now || Date.now();
      let cut = 0;
      if (range === "hour") cut = now - 3600e3;
      else if (range === "today") { const d = new Date(now); d.setHours(0, 0, 0, 0); cut = d.getTime(); }
      const n = h.length;
      h = range === "all" ? [] : h.filter(e => e.ts < cut);
      write(); return n - h.length;
    },
    size: () => h.length
  };
}

function init() {
  const store = create(path.join(app.getPath("userData"), "history.json"));
  ipcMain.on("hist:add", (_e, u, t) => { try { store.add(u, t); } catch (_) {} });
  ipcMain.on("hist:title", (_e, u, t) => { try { store.title(u, t); } catch (_) {} });
  ipcMain.handle("hist:list", (_e, q, limit) => store.list(q, Math.min(+limit || 400, 1000)));
  ipcMain.handle("hist:del", (_e, ts, u) => store.del(ts, u));
  ipcMain.handle("hist:clear", (_e, range) => store.clear(range));
  app.on("before-quit", () => store.flush());
  return store;
}

module.exports = { init, create };
