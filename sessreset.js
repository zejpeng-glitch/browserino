"use strict";
// Svuotamento "pulito" della sessione dei siti (la partizione persist:browserino).
// Si lancia solo quando lo chiede l'utente (menu del pulsante ⟳). Tre livelli, dal più leggero:
//   "light"   cache HTTP, service worker, cache dei worker (Cache API), shader, cache del codice e dei DNS.
//             Non tocca login né dati dei siti: serve contro worker vecchi e file in cache rimasti incollati.
//   "storage" in più localStorage, IndexedDB, WebSQL e file system dei siti. Qualche sito può chiedere di nuovo l'accesso.
//   "all"     in più i cookie: si esce da tutti i siti.
// Con "origin" (es. "https://sito.it") vale solo per quel sito: la cache HTTP si toglie solo per quell'origine se
// l'Electron in uso lo permette, i DNS e la cache del codice restano.
const LIGHT = ["serviceworkers", "cachestorage", "shadercache"];
const DATA = ["localstorage", "indexdb", "websql", "filesystem"];

const sizeOf = async ses => { try { return await ses.getCacheSize(); } catch (_) { return 0; } };

async function clear(ses, opts) {
  opts = opts || {};
  const level = ["light", "storage", "all"].includes(opts.level) ? opts.level : "light";
  let origin = null;
  if (opts.origin) { try { const o = new URL(opts.origin); if (/^https?:$/.test(o.protocol)) origin = o.origin; } catch (_) {} }
  const storages = LIGHT.slice();
  if (level !== "light") storages.push(...DATA);
  if (level === "all") storages.push("cookies");

  const steps = [], errors = [];
  const run = async (name, fn) => { try { await fn(); steps.push(name); } catch (e) { errors.push(name + ": " + ((e && e.message) || e)); } };
  const before = await sizeOf(ses);

  // 1) cache HTTP
  if (origin && typeof ses.clearData === "function") await run("cache del sito", () => ses.clearData({ dataTypes: ["cache"], origins: [origin] }));
  else await run("cache", () => ses.clearCache());
  // 2) service worker, cache dei worker e dati dei siti (tutti, oppure solo quelli di un'origine)
  await run("storage", () => ses.clearStorageData(origin ? { origin, storages } : { storages }));
  // 3) solo se è per tutti i siti: cache del codice compilato e dei DNS
  if (!origin) {
    if (typeof ses.clearCodeCaches === "function") await run("cache del codice", () => ses.clearCodeCaches({ urls: [] }));
    if (typeof ses.clearHostResolverCache === "function") await run("DNS", () => ses.clearHostResolverCache());
  }
  await run("scrittura su disco", () => ses.flushStorageData());

  const after = await sizeOf(ses);
  return { ok: errors.length === 0, level, origin, steps, errors, freed: Math.max(0, before - after) };
}

module.exports = { clear, LIGHT, DATA };
