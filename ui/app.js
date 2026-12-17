"use strict";
var $ = function (id) { return document.getElementById(id); };
var addr = $("addr"), cfg = { favs: [], blockJump: true, favbar: true, twitch: true, autoPip: ["twitch.tv", "youtube.com"], last: "" };
var tabs = [], cur = null, view = null, tabSeq = 1, dragTab = null;
var IS_MAC = /Mac/i.test(navigator.platform);
var toastT;
function toast(s, ms) { var t = $("toast"); t.textContent = s; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove("show"); }, ms || 2200); }

function norm(s) {
  s = s.trim(); if (!s) return "";
  if (/^(https?:\/\/|file:|data:|about:)/i.test(s)) return s;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/.*)?$/.test(s)) return "http://" + s;
  if (/^[^\s]+\.[^\s]{2,}(\/.*)?$/.test(s)) return "https://" + s;
  return "https://www.google.com/search?q=" + encodeURIComponent(s);
}
function save() { window.bn.setCfg({ favs: cfg.favs, blockJump: cfg.blockJump, favbar: cfg.favbar, autoPip: cfg.autoPip }); drawFavBar(); }

// ---------------- schede ----------------
function tabLabel(t) {
  if (t.sleeping) return "💤 " + (t.title || hostName(t.url));
  if (t.home) return "Nuova scheda";
  if (t.title) return t.title;
  try { return new URL(t.url).hostname; } catch (e) { return t.url || "Nuova scheda"; }
}
function hostName(u) { try { return new URL(u).hostname; } catch (e) { return u || "Nuova scheda"; } }
function drawTabs() {
  var box = $("tabs"); box.innerHTML = "";
  tabs.forEach(function (t) {
    var d = document.createElement("div"); d.className = "tab" + (t === cur ? " act" : ""); d.title = tabLabel(t);
    var s = document.createElement("span"); s.textContent = tabLabel(t);
    var x = document.createElement("i"); x.textContent = "✕"; x.title = "Chiudi (Ctrl+W)";
    x.onclick = function (e) { e.stopPropagation(); closeTab(t); };
    d.onclick = function () { select(t); };
    // trascina: riordina tra le schede, oppure fuori dalla finestra per aprirla in una finestra nuova
    d.draggable = true;
    d.ondragstart = function (e) { e.dataTransfer.setData("text/plain", "bn-tab:" + t.id); e.dataTransfer.effectAllowed = "move"; dragTab = t; };
    d.ondragover = function (e) { if (dragTab && dragTab !== t) { e.preventDefault(); d.classList.add("dover"); } };
    d.ondragleave = function () { d.classList.remove("dover"); };
    d.ondrop = function (e) {
      e.preventDefault(); d.classList.remove("dover");
      if (!dragTab || dragTab === t) return;
      var from = tabs.indexOf(dragTab), to = tabs.indexOf(t);
      tabs.splice(from, 1); tabs.splice(to, 0, dragTab); dragTab = null; drawTabs();
    };
    d.ondragend = function (e) {
      var tt = dragTab; dragTab = null;
      if (!tt || tabs.indexOf(tt) < 0 || tabs.length < 2) return;
      var out = e.screenX < window.screenX || e.screenX > window.screenX + window.outerWidth || e.screenY < window.screenY || e.screenY > window.screenY + window.outerHeight;
      if (!out || tt.home || !/^https?:/i.test(tt.url || "")) return;
      window.bn.tabTear(tt.url, e.screenX, e.screenY).then(function (ok) { if (ok) closeTab(tt); });
    };
    d.onauxclick = function (e) { if (e.button === 1) { e.preventDefault(); closeTab(t); } };
    d.appendChild(s); d.appendChild(x); box.appendChild(d);
  });
  var n = document.createElement("button"); n.id = "tabnew"; n.textContent = "+"; n.title = "Nuova scheda (Ctrl+T)";
  n.onclick = function () { newTab(null, true); addr.focus(); };
  box.appendChild(n);
  if (cur) document.title = (cur.home ? "Browserino" : tabLabel(cur) + " – Browserino");
}

function newTab(url, activate) {
  var v = document.createElement("webview");
  v.setAttribute("partition", "persist:browserino");
  v.className = "bg";
  $("stage").insertBefore(v, $("home"));
  var t = { id: tabSeq++, view: v, ready: false, wcId: null, home: true, title: "", url: "", sleeping: false, last: Date.now() };
  tabs.push(t);
  wire(t);
  if (activate !== false) select(t);
  if (url) navTab(t, url);
  drawTabs();
  return t;
}
function select(t) {
  if (cur && cur !== t) { cur.last = Date.now(); autoPip(cur, true); }
  if (t.autoPipOn) autoPip(t, false);
  if (t.sleeping) wakeTab(t);
  cur = t; view = t.view; t.last = Date.now();
  tabs.forEach(function (x) { if (x.view) x.view.classList.toggle("bg", x !== t || x.home); });
  $("home").classList.toggle("hide", !t.home);
  addr.value = t.home ? "" : t.url;
  if (t.home) drawTiles();
  drawTabs(); refreshNav(); refreshFav();
  window.bn.vidActive(t.home || !t.wcId ? null : t.wcId);
  if (!t.home) try { t.view.focus(); } catch (e) {}
}
function closeTab(t) {
  var i = tabs.indexOf(t); if (i < 0) return;
  tabs.splice(i, 1);
  try { if (t.view) t.view.remove(); } catch (e) {}
  if (!tabs.length) { newTab(null, true); return; }
  if (cur === t) select(tabs[Math.min(i, tabs.length - 1)]); else drawTabs();
}
function navTab(t, u) {
  u = norm(u); if (!u) return;
  t.home = false; t.url = u;
  if (t.view.getAttribute("src") === u) t.view.reload(); else t.view.setAttribute("src", u);
  if (t === cur) {
    $("home").classList.add("hide"); t.view.classList.remove("bg"); addr.value = u;
    try { t.view.focus(); } catch (e) {}
    if (t.wcId) window.bn.vidActive(t.wcId);
  }
  drawTabs();
}
function go(u) { navTab(cur, u); }
function showHome() {
  cur.home = true; view.classList.add("bg"); $("home").classList.remove("hide"); addr.value = "";
  drawTiles(); drawTabs(); refreshFav(); window.bn.vidActive(null);
}

// ---- schede addormentate: dopo 10 minuti in background (e senza audio) la scheda libera la RAM ----
var SLEEP_MS = 10 * 60 * 1000;
function sleepTab(t) {
  if (t === cur || t.home || t.sleeping || !t.ready || !t.view) return;
  var audible = false; try { audible = t.view.isCurrentlyAudible(); } catch (e) {}
  if (audible) return;
  try { t.title = t.view.getTitle() || t.title; t.url = t.view.getURL() || t.url; } catch (e) {}
  try { t.view.remove(); } catch (e) {}
  t.view = null; t.ready = false; t.wcId = null; t.sleeping = true;
  drawTabs();
}
function wakeTab(t) {
  var v = document.createElement("webview");
  v.setAttribute("partition", "persist:browserino"); v.className = "bg";
  $("stage").insertBefore(v, $("home"));
  t.view = v; t.sleeping = false; wire(t);
  v.setAttribute("src", t.url);
}
setInterval(function () {
  var now = Date.now();
  tabs.forEach(function (t) { if (t !== cur && !t.sleeping && !t.home && !t.autoPipOn && now - t.last > SLEEP_MS) sleepTab(t); });
}, 60000);

function wire(t) {
  var v = t.view;
  v.addEventListener("dom-ready", function () {
    t.ready = true;
    try { t.wcId = v.getWebContentsId(); } catch (e) {}
    if (t === cur && !t.home && t.wcId) window.bn.vidActive(t.wcId);
    refreshNav();
  });
  v.addEventListener("did-navigate", function (e) {
    t.url = e.url; t.home = false;
    if (cfg.histOff !== true) window.bn.histAdd(e.url, "");
    if (t === cur) { addr.value = e.url; refreshNav(); refreshFav(); }
    drawTabs();
  });
  v.addEventListener("did-navigate-in-page", function (e) { if (e.isMainFrame) { t.url = e.url; if (cfg.histOff !== true) window.bn.histAdd(e.url, ""); if (t === cur) { addr.value = e.url; refreshNav(); refreshFav(); } } });
  v.addEventListener("did-stop-loading", function () { if (t === cur) refreshNav(); });
  v.addEventListener("page-favicon-updated", function (e) { if (e.favicons && e.favicons[0]) t.icon = e.favicons[0]; });
  v.addEventListener("page-title-updated", function (e) { t.title = e.title; if (cfg.histOff !== true && t.url) window.bn.histTitle(t.url, e.title); drawTabs(); });
  v.addEventListener("did-fail-load", function (e) { if (e.isMainFrame && e.errorCode !== -3 && t === cur) toast("Non riesco ad aprire la pagina (" + e.errorDescription + ")"); });
}

// ---------------- barra e preferiti ----------------
// ---- preferiti: spostamento con il trascinamento + anteprima ----
var dragFrom = -1;
function moveFav(from, to) {
  if (from < 0 || to < 0 || from === to || from >= cfg.favs.length) return;
  var f = cfg.favs.splice(from, 1)[0]; cfg.favs.splice(to, 0, f);
  save(); drawTiles(); refreshFav();
}
function dragWire(el, i, cls) {
  el.draggable = true;
  el.ondragstart = function (e) { dragFrom = i; el.classList.add("drag"); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", String(i)); } catch (x) {} };
  el.ondragend = function () { dragFrom = -1; el.classList.remove("drag"); document.querySelectorAll(".over").forEach(function (n) { n.classList.remove("over"); }); };
  el.ondragover = function (e) { if (dragFrom < 0) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; el.classList.add("over"); };
  el.ondragleave = function () { el.classList.remove("over"); };
  el.ondrop = function (e) { e.preventDefault(); el.classList.remove("over"); moveFav(dragFrom, i); dragFrom = -1; };
}
function makeThumb(i) {
  var f = cfg.favs[i]; if (!f) return;
  var tile = $("tiles").children[i]; if (tile) tile.classList.add("busy");
  toast("Carico l'anteprima di " + (f.title || hostName(f.url)) + "…", 4000);
  window.bn.thumb(f.url).then(function (r) {
    var g = cfg.favs.filter(function (x) { return x.url === f.url; })[0];
    if (r && r.ok && g) { g.thumb = r.data; save(); toast("Anteprima pronta"); }
    else toast("Non sono riuscito a fare l'anteprima" + (r && r.err ? " (" + r.err + ")" : ""), 4000);
    drawTiles();
  });
}
function favMenu(i) {
  var f = cfg.favs[i];
  var items = [
    ["Apri in una nuova scheda", function () { newTab(f.url, true); }],
    ["Rinomina…", function () { renameFav(i); }],
    [f.thumb ? "Aggiorna anteprima" : "Carica anteprima", function () { makeThumb(i); }]
  ];
  if (f.thumb) items.push(["Togli anteprima", function () { delete f.thumb; save(); drawTiles(); }]);
  items.push(["Copia indirizzo", function () { navigator.clipboard.writeText(f.url).then(function () { toast("Copiato"); }); }]);
  items.push(["Rimuovi dai preferiti", function () { cfg.favs.splice(i, 1); save(); drawTiles(); refreshFav(); }]);
  return items;
}
function drawTiles() {
  var t = $("tiles"); t.innerHTML = "";
  if (!cfg.favs.length) { t.innerHTML = '<p style="color:#8b94a7">Ancora nessun preferito. Apri un sito e premi ☆.</p>'; }
  cfg.favs.forEach(function (f, i) {
    var d = document.createElement("div"); d.className = "tile" + (f.thumb ? " th" : "");
    if (f.thumb) { var im = document.createElement("img"); im.className = "ti"; im.src = f.thumb; im.draggable = false; d.appendChild(im); }
    var box = document.createElement("div"); box.className = "tx";
    var b = document.createElement("b"); b.textContent = f.title || f.url;
    var s = document.createElement("span"); s.textContent = f.url;
    var x = document.createElement("i"); x.textContent = "✕";
    x.onclick = function (e) { e.stopPropagation(); cfg.favs.splice(i, 1); save(); drawTiles(); };
    d.onclick = function () { go(f.url); };
    d.onauxclick = function (e) { if (e.button === 1) { e.preventDefault(); newTab(f.url, false); toast("Aperto in una nuova scheda"); } };
    d.oncontextmenu = function (e) { e.preventDefault(); showMenu(e.clientX, e.clientY, favMenu(i)); };
    dragWire(d, i);
    box.appendChild(b); box.appendChild(s);
    if (f.thumb) { d.appendChild(box); d.appendChild(x); } else { d.appendChild(x); d.appendChild(b); d.appendChild(s); }
    t.appendChild(d);
  });
}
function drawFavBar() {
  var b = $("favbar"); b.innerHTML = "";
  b.classList.toggle("hide", cfg.favbar === false);
  if (!cfg.favs.length) { b.innerHTML = '<span class="fempty">I tuoi preferiti appariranno qui: premi ☆ su un sito (Ctrl+Maiusc+B nasconde la barra)</span>'; return; }
  cfg.favs.forEach(function (f, i) {
    var c = document.createElement("div"); c.className = "fchip"; c.title = (f.title || "") + "\n" + f.url;
    if (f.icon) { var im = document.createElement("img"); im.src = f.icon; im.onerror = function () { im.remove(); }; c.appendChild(im); }
    var s = document.createElement("span"); s.textContent = f.title || hostName(f.url); c.appendChild(s);
    c.onclick = function (e) { if (e.ctrlKey || e.metaKey) newTab(f.url, false); else go(f.url); };
    c.onauxclick = function (e) { if (e.button === 1) { e.preventDefault(); newTab(f.url, false); toast("Aperto in una nuova scheda"); } };
    c.oncontextmenu = function (e) { e.preventDefault(); showMenu(e.clientX, e.clientY, favMenu(i)); };
    dragWire(c, i);
    b.appendChild(c);
  });
}
function renameFav(i) {
  var f = cfg.favs[i]; if (!f) return;
  var m = document.createElement("div"); m.id = "cmenu"; closeMenu();
  m.style.cssText = "left:50%;top:30%;transform:translateX(-50%);padding:12px;width:min(360px,90vw)";
  var inp = document.createElement("input"); inp.value = f.title || hostName(f.url); inp.spellcheck = false;
  inp.style.cssText = "width:100%;height:34px;border-radius:8px;border:1px solid var(--line);background:#0b0e14;color:var(--tx);padding:0 10px;font:inherit";
  var hint = document.createElement("div"); hint.textContent = "Invio per salvare, Esc per annullare. Vuoto = nome originale del sito."; hint.style.cssText = "color:var(--mut);font-size:12px;padding:6px 2px 0;cursor:default";
  m.appendChild(inp); m.appendChild(hint); document.body.appendChild(m);
  function done(ok) {
    if (ok) { var v = inp.value.trim(); if (v) { f.title = v; f.custom = true; } else { delete f.custom; f.title = hostName(f.url); } save(); drawTiles(); }
    m.remove();
  }
  inp.onkeydown = function (e) { e.stopPropagation(); if (e.key === "Enter") done(true); else if (e.key === "Escape") done(false); };
  inp.onblur = function () { setTimeout(function () { if (document.body.contains(m)) done(true); }, 0); };
  inp.focus(); inp.select();
}
function showMenu(x, y, items) {
  closeMenu();
  var m = document.createElement("div"); m.id = "cmenu";
  items.forEach(function (it) { var d = document.createElement("div"); d.textContent = it[0]; d.onclick = function () { closeMenu(); it[1](); }; m.appendChild(d); });
  document.body.appendChild(m);
  m.style.left = Math.min(x, innerWidth - m.offsetWidth - 6) + "px"; m.style.top = Math.min(y, innerHeight - m.offsetHeight - 6) + "px";
  setTimeout(function () { document.addEventListener("mousedown", function h(e) { if (e.target.closest && e.target.closest("#cmenu")) return; document.removeEventListener("mousedown", h); closeMenu(); }); }, 0);
}
function closeMenu() { var m = $("cmenu"); if (m) m.remove(); }
window.addEventListener("blur", closeMenu);
window.bn.onPasteGo(function (t) { if (document.activeElement === addr) { addr.value = t; go(t); } else go(t); });

function curUrl() { return cur && cur.ready && !cur.home ? view.getURL() : ""; }
function isFav() { var u = curUrl(); return !!u && cfg.favs.some(function (f) { return f.url === u; }); }
function refreshFav() { $("fav").textContent = isFav() ? "★" : "☆"; }
function refreshNav() {
  try { $("back").disabled = !(cur && cur.ready && !cur.home && view.canGoBack()); $("fwd").disabled = !(cur && cur.ready && !cur.home && view.canGoForward()); }
  catch (e) {}
}

$("back").onclick = function () { view.goBack(); };
$("fwd").onclick = function () { view.goForward(); };
$("reload").onclick = function () { if (!cur.home) view.reload(); };

// ---------------- reset della sessione dei siti (tasto destro su ⟳, Ctrl+F5, Ctrl+Maiusc+Canc) ----------------
// Mai in automatico al cambio scheda: service worker e cache sono per sito, non per scheda,
// e svuotarli ogni volta rallenterebbe le pagine e farebbe uscire dai siti. Solo se lo chiede l'utente.
var clearing = false;
function hardReload() { if (cur && !cur.home) { try { view.reloadIgnoringCache(); } catch (e) { view.reload(); } } }
function originOf(u) { try { var o = new URL(u); return /^https?:$/.test(o.protocol) ? o.origin : ""; } catch (e) { return ""; } }
function mb(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }
function resetSession(level, thisSite) {
  if (clearing) return;
  var origin = thisSite ? originOf(curUrl()) : "";
  if (thisSite && !origin) { toast("Apri prima un sito"); return; }
  clearing = true; toast("Pulizia in corso…", 8000);
  window.bn.sessClear({ level: level, origin: origin }).then(function (r) {
    clearing = false;
    toast(r.ok ? "Pulito" + (r.freed ? " · liberati " + mb(r.freed) : "") : "Pulizia incompleta: " + r.errors[0], r.ok ? 2600 : 5000);
    if (cur && !cur.home) { try { view.reloadIgnoringCache(); } catch (e) { view.reload(); } }
  }, function (e) { clearing = false; toast("Pulizia non riuscita: " + (e && e.message || e), 5000); });
}
function sessMenu(x, y) {
  var host = ""; try { host = new URL(curUrl()).hostname; } catch (e) {}
  var items = [["Ricarica ignorando la cache", hardReload]];
  if (host) items.push(["Pulisci cache e service worker di " + host, function () { resetSession("light", true); }]);
  items.push(["Pulisci cache e service worker (tutti i siti)", function () { resetSession("light", false); }]);
  items.push(["Pulisci anche i dati dei siti (non i login)", function () { resetSession("storage", false); }]);
  items.push(["Esci da tutti i siti (cancella anche i cookie)", function () { sureBtnMenu(); }]);
  showMenu(x, y, items);
}
var armedAll = 0;
function sureBtnMenu() {
  if (Date.now() - armedAll < 5000) { armedAll = 0; resetSession("all", false); return; }
  armedAll = Date.now(); toast("Esci da tutti i siti: rifai il clic sulla voce entro 5 secondi per confermare", 5000);
  var r = $("reload").getBoundingClientRect(); sessMenu(r.left, r.bottom + 4);
}
$("reload").addEventListener("contextmenu", function (e) { e.preventDefault(); var r = $("reload").getBoundingClientRect(); sessMenu(r.left, r.bottom + 4); });
// cattura BaseUrl: clic = acceso/spento, clic destro = scegli file / mostra file
var buSt = { on: false, file: "", count: 0 };
function drawBu() {
  var b = $("bu"); b.classList.toggle("on", !!buSt.on);
  $("bun").textContent = buSt.on || buSt.count ? String(buSt.count) : "";
  b.title = (buSt.on ? "Cattura BaseUrl: ACCESA" : "Cattura BaseUrl: spenta") + " (" + buSt.count + " salvati)\nFile: " + buSt.file + "\nClic: acceso/spento. Clic destro: file di log";
}
window.bn.buGet().then(function (s) { buSt = s; drawBu(); });
$("bu").onclick = function () { window.bn.buSet(!buSt.on).then(function (s) { buSt = s; drawBu(); toast(s.on ? "Cattura BaseUrl accesa, lista riletta: " + s.count + " righe. File: " + s.file : "Cattura BaseUrl spenta (" + s.count + " righe nel file)", s.on ? 4000 : 2200); }); };
$("bu").addEventListener("contextmenu", function (e) {
  e.preventDefault(); var r = $("bu").getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, [
    [buSt.on ? "Spegni la cattura" : "Accendi la cattura", function () { $("bu").onclick(); }],
    ["Scegli il file di log…", function () { window.bn.buFile().then(function (s) { buSt = s; drawBu(); toast("File di log: " + s.file + " (" + s.count + " già dentro)", 4500); }); }],
    ["Mostra il file nella cartella", function () { window.bn.buReveal(); }]
  ]);
});
window.bn.onBaseUrl(function (d) {
  if (d.error) { toast("BaseUrl: non riesco a scrivere il file (" + d.error + ")", 6000); return; }
  buSt.count = d.n; buSt.file = d.file; drawBu();
  toast("🔗 BaseUrl #" + d.n + " salvato: " + d.url.replace(/^https?:\/\//, ""), 3500);
});
// cattura file bulk: clic = acceso/spento, clic destro = file di log, configurazione
var bkSt = { on: false, file: "", count: 0, apiOn: true, apiFile: "", apiCount: 0 };
function drawBk() {
  var b = $("bk"); b.classList.toggle("on", !!bkSt.on);
  $("bkn").textContent = bkSt.on || bkSt.count ? String(bkSt.count) : "";
  b.title = (bkSt.on ? "Cattura file bulk: ACCESA" : "Cattura file bulk: spenta") + " (" + bkSt.count + " salvati)\nFile: " + bkSt.file + "\nEndpoint API di download: " + (bkSt.apiOn ? "ACCESO" : "spento") + " (stesso file)\nConfigurazione: " + (bkSt.confFile || "") + "\nClic: acceso/spento. Clic destro: file di log e configurazione";
}
window.bn.bkGet().then(function (s) { bkSt = s; drawBk(); });
$("bk").onclick = function () { window.bn.bkSet(!bkSt.on).then(function (s) { bkSt = s; drawBk(); toast(s.on ? "Cattura file bulk accesa, lista riletta: " + s.count + " righe. File: " + s.file : "Cattura file bulk spenta (" + s.count + " righe nel file)", s.on ? 4000 : 2200); }); };
$("bk").addEventListener("contextmenu", function (e) {
  e.preventDefault(); var r = $("bk").getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, [
    [bkSt.on ? "Spegni la cattura dei file" : "Accendi la cattura dei file", function () { $("bk").onclick(); }],
    [bkSt.apiOn ? "Spegni la cattura degli endpoint API di download" : "Accendi la cattura degli endpoint API di download", function () { window.bn.bkApi(!bkSt.apiOn).then(function (s) { bkSt = s; drawBk(); toast(s.apiOn ? "Endpoint API di download: acceso (stesso file: " + s.file + ")" : "Endpoint API di download: spento", 4000); }); }],
    ["Scegli il file di log…", function () { window.bn.bkFile().then(function (s) { bkSt = s; drawBk(); toast("File di log: " + s.file + " (" + s.count + " già dentro)", 4500); }); }],
    ["Mostra il file nella cartella", function () { window.bn.bkReveal(); }],
    ["Modifica estensioni e filtri (apre il file di configurazione)", function () { window.bn.bkConf().then(function (r) { if (r && r.error) toast("Non riesco ad aprire la configurazione: " + r.error, 5000); else toast("Salva il file e le modifiche valgono entro pochi secondi", 4500); }); }],
    ["Ricarica la configurazione ora", function () { window.bn.bkReload().then(function (r) { toast(r && r.error ? "Configurazione non valida, uso la precedente: " + r.error : "Configurazione ricaricata", r && r.error ? 6000 : 2200); }); }]
  ]);
});
window.bn.onBulkUrl(function (d) {
  var api = d.kind === "api";
  if (d.error) { toast((api ? "Endpoint API: non riesco a scrivere il file (" : "File bulk: non riesco a scrivere il file (") + d.error + ")", 6000); return; }
  bkSt.count = d.n; bkSt.file = d.file;
  drawBk();
  toast((api ? "🧩 API #" : "📦 File #") + d.n + " salvato: " + d.url.replace(/^https?:\/\//, ""), 3500);
});
$("homeBtn").onclick = showHome;
addr.onkeydown = function (e) { if (e.key === "Enter") go(addr.value); };
$("fav").onclick = function () {
  if (cur.home || !cur.ready) return;
  var u = view.getURL();
  var i = cfg.favs.findIndex(function (f) { return f.url === u; });
  if (i >= 0) { cfg.favs.splice(i, 1); toast("Tolto dai preferiti"); }
  else { cfg.favs.push({ url: u, title: view.getTitle(), icon: cur.icon || "" }); toast("Aggiunto ai preferiti"); }
  save(); refreshFav();
};
$("jump").onclick = function () { cfg.blockJump = !cfg.blockJump; save(); drawJump(); toast(cfg.blockJump ? "Salti di pagina bloccati" : "Salti di pagina permessi"); };
// PiP automatico per sito: quando lasci la scheda (o minimizzi) con un video che sta andando
function pipSite(u) { var h = hostName(u).replace(/^(www|m)\./, ""); return h; }
function pipOnFor(u) {
  var h = hostName(u);
  return cfg.autoPip.some(function (e) { return h === e || h.endsWith("." + e); });
}
function autoPip(t, enter) {
  if (!t || t.home || !t.wcId || !t.url) return;
  if (enter) {
    if (!pipOnFor(t.url)) return;
    window.bn.pip(t.wcId, "enter").then(function (r) { if (r === "on") t.autoPipOn = true; });
  } else if (t.autoPipOn) {
    t.autoPipOn = false;
    window.bn.pip(t.wcId, "exit");
  }
}
document.addEventListener("visibilitychange", function () { autoPip(cur, document.hidden); });
$("pip").oncontextmenu = function (e) {
  e.preventDefault();
  var u = cur && !cur.home ? cur.url : "";
  var items = [];
  if (u) {
    var site = pipSite(u), on = pipOnFor(u);
    items.push([(on ? "✓ " : "") + "PiP automatico su " + site, function () {
      if (on) cfg.autoPip = cfg.autoPip.filter(function (x) { var h = hostName(u); return !(h === x || h.endsWith("." + x)); });
      else cfg.autoPip.push(site);
      save(); toast(on ? "PiP automatico spento per " + site : "PiP automatico acceso per " + site + ": parte quando lasci la scheda o minimizzi");
    }]);
  }
  items.push(["Siti con PiP automatico: " + (cfg.autoPip.join(", ") || "nessuno"), function () {}]);
  var r = $("pip").getBoundingClientRect(); showMenu(Math.max(6, r.left - 120), r.bottom + 4, items);
};
function doPip() {
  if (!cur || cur.home || !cur.wcId) { toast("Apri prima una pagina con un video"); return; }
  window.bn.pip(cur.wcId).then(function (r) {
    if (r === "on") toast("Video in finestrina. Premi di nuovo per rimetterlo qui");
    else if (r === "off") toast("Video rimesso nella pagina");
    else if (r === "none") toast("Non trovo un video in questa pagina (fallo partire prima)");
    else toast("Il sito non lo permette (" + String(r).replace(/^err:/, "") + ")", 4000);
  });
}
$("pip").onclick = doPip;
// ---------------- filtro YouTube ----------------
var yt = null;
var YT_OPTS = [
  ["shorts", "Nascondi gli Shorts (i link /shorts si aprono come video normali)"],
  ["ads", "Nascondi banner e spazi pubblicitari della pagina"],
  ["extra", "Nascondi le sezioni extra in home e ricerca (post, notizie, «per te»)"],
  ["endcards", "Nascondi schede e suggerimenti sopra il video"],
  ["chips", "Nascondi la barra delle categorie in home"],
  ["home", "Home vuota: nascondi tutti i video consigliati"],
  ["related", "Nascondi i video consigliati accanto al video"],
  ["comments", "Nascondi i commenti"],
  ["autoplay", "Spegni la riproduzione automatica del prossimo video"]
];
function ytSave() { window.bn.ytSave(yt).then(function (c) { if (c) yt = c; drawYt(); }); }
function drawYt() {
  if (!yt) return;
  $("yt_on").checked = yt.on; $("yt_only").checked = yt.only;
  $("ytbtn").classList.toggle("on", yt.on && (yt.only || Object.keys(yt.opts).some(function (k) { return yt.opts[k]; })));
  var box = $("ytopts"); box.innerHTML = "";
  YT_OPTS.forEach(function (o) {
    var l = document.createElement("label"); l.className = "yrow";
    var c = document.createElement("input"); c.type = "checkbox"; c.checked = !!yt.opts[o[0]];
    c.onchange = function () { yt.opts[o[0]] = c.checked; ytSave(); };
    l.appendChild(c); l.appendChild(document.createTextNode(o[1])); box.appendChild(l);
  });
  var lst = $("ytlist"); lst.innerHTML = "";
  if (!yt.chans.length) lst.innerHTML = '<div class="yempty">Nessun canale nella lista.</div>';
  yt.chans.forEach(function (c, i) {
    var d = document.createElement("div"); d.className = "ych";
    var s = document.createElement("span"); s.textContent = c.name || c.key; d.appendChild(s);
    if (c.key && c.name) { var k = document.createElement("small"); k.textContent = c.key; d.appendChild(k); }
    var x = document.createElement("i"); x.textContent = "✕"; x.title = "Togli dalla lista";
    x.onclick = function () { yt.chans.splice(i, 1); ytSave(); };
    d.appendChild(x); lst.appendChild(d);
  });
}
function ytHas(c) { return yt.chans.some(function (e) { return (c.key && e.key === c.key) || (c.name && e.name && e.name.toLowerCase() === c.name.toLowerCase()); }); }
function ytAdd(c) {
  if (ytHas(c)) { toast("Questo canale è già nella lista"); return; }
  yt.chans.push(c); ytSave(); toast("Canale aggiunto: " + (c.name || c.key));
}
$("ytbtn").onclick = function () { togglePanel("ytpanel"); if (!yt) window.bn.ytLoad().then(function (c) { yt = c; drawYt(); }); else drawYt(); };
$("ytx").onclick = function () { $("ytpanel").classList.add("hide"); };
$("yt_on").onchange = function () { yt.on = $("yt_on").checked; ytSave(); };
$("yt_only").onchange = function () { yt.only = $("yt_only").checked; ytSave(); if (yt.only && !yt.chans.length) toast("Aggiungi almeno un canale, altrimenti non vedi nulla", 4000); };
$("ytcur").onclick = function () {
  if (!cur || cur.home || !cur.wcId) { toast("Apri prima un video o la pagina di un canale su YouTube"); return; }
  window.bn.ytChannel(cur.wcId).then(function (c) {
    if (!c) toast("Qui non vedo un canale: apri un video o la pagina di un canale di YouTube", 4000); else ytAdd(c);
  });
};
function ytManual() {
  var v = $("ytman").value.trim(); if (!v) return;
  var key = "", id = "", name = "";
  try {
    var path = /^https?:/i.test(v) ? new URL(v).pathname : v;
    var m = decodeURIComponent(path).match(/(@[^\/?#\s]+)|channel\/(UC[\w-]+)/);
    if (m && m[1]) { key = m[1].toLowerCase(); name = m[1]; }
    else if (m && m[2]) { key = "channel/" + m[2].toLowerCase(); id = m[2]; name = m[2]; }
  } catch (e) {}
  if (!key) { if (/^UC[\w-]{20,}$/.test(v)) { key = "channel/" + v.toLowerCase(); id = v; name = v; } else name = v; }
  ytAdd({ key: key, id: id, name: name }); $("ytman").value = "";
}
$("ytmanb").onclick = ytManual;
$("ytman").onkeydown = function (e) { e.stopPropagation(); if (e.key === "Enter") ytManual(); };
window.bn.ytLoad().then(function (c) { yt = c; drawYt(); });
function drawTw() { $("tw").classList.toggle("on", cfg.twitch !== false); }
$("tw").onclick = function () {
  cfg.twitch = cfg.twitch === false; drawTw(); window.bn.twitchSet(cfg.twitch);
  toast(cfg.twitch ? "Blocco pubblicità Twitch acceso: ricarica la pagina di Twitch" : "Blocco pubblicità Twitch spento");
};
function drawJump() { $("jump").classList.toggle("on", !!cfg.blockJump); }

window.bn.onBlocked(function (d) {
  $("shield").textContent = "🛡 " + d.n;
  if (d.kind !== "pubblicità") toast("Bloccato: " + d.kind);
});
var lastNavStep = 0;
window.bn.onNavStep(function (d) {
  var n = Date.now(); if (n - lastNavStep < 450) return; lastNavStep = n; // il tasto può arrivare da due strade: conta una volta sola
  if (!cur || cur.home) return;
  try { if (d < 0) { if (view.canGoBack()) view.goBack(); } else if (view.canGoForward()) view.goForward(); } catch (e) {}
});
window.bn.onNewTab(function (url, fg) { newTab(url, !!fg); if (!fg) toast("Aperto in una nuova scheda"); });

// ---------------- video: elenco, player pulito, download ----------------
var vlist = [];
function fmtSize(n) { return n ? (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + " MB") : ""; }
function renderVideos() {
  var box = $("vlist"); box.innerHTML = "";
  if (!vlist.length) {
    var e = document.createElement("div"); e.id = "vempty";
    e.textContent = "Nessun video ancora in questa scheda. Fai partire il video nella pagina (anche solo un attimo) oppure premi Scansiona.";
    box.appendChild(e); return;
  }
  vlist.forEach(function (v) {
    var r = document.createElement("div"); r.className = "vrow";
    if (v.kind === "mse") {
      var ci = document.createElement("div"); ci.className = "vi";
      var cl = document.createElement("div"); cl.className = "vl"; cl.textContent = v.label;
      var ch = document.createElement("div"); ch.className = "vh"; ch.textContent = v.host + " · per quando non c'è un link: registra il video mentre scorre (anche accelerato)";
      ci.appendChild(cl); ci.appendChild(ch);
      var cb = document.createElement("button"); cb.textContent = "⏺ Cattura"; cb.title = "Copia il video mentre il player lo riproduce";
      cb.onclick = function () { window.bn.vidCapture(v.id).then(function (x) { if (x && x.error) toast(x.error, 6000); else toast("Cattura partita: fai andare il video. Quando vuoi premi ⏹ Salva nel pannello.", 5000); }); };
      r.appendChild(ci); r.appendChild(cb); box.appendChild(r); return;
    }
    var i = document.createElement("div"); i.className = "vi";
    var l = document.createElement("div"); l.className = "vl"; l.textContent = v.label;
    var h = document.createElement("div"); h.className = "vh"; h.textContent = v.host + (v.src === "pagina" ? " · trovato nella pagina" : "");
    i.appendChild(l); i.appendChild(h);
    var p = document.createElement("button"); p.textContent = "▶ Guarda"; p.title = "Apri in un player pulito, senza pubblicità";
    p.onclick = function () { window.bn.vidPlay(v.id); $("vpanel").classList.add("hide"); };
    var d = document.createElement("button"); d.textContent = "⬇"; d.title = "Scarica il file";
    var m = document.createElement("button"); m.textContent = "🎵 MP3"; m.title = "Ricava solo l'audio in mp3";
    if (v.drm || v.live) { d.disabled = m.disabled = true; d.title = m.title = v.drm ? "Protetto da DRM" : "Diretta: non scaricabile"; }
    function dl(mode) { return function () { window.bn.vidDownload(v.id, mode).then(function (x) { if (x && x.error) toast(x.error); }); }; }
    d.onclick = dl("video"); m.onclick = dl("mp3");
    r.appendChild(i); if (v.kind !== "audio") r.appendChild(p); r.appendChild(d); if (!v.isMp3) r.appendChild(m); box.appendChild(r);
  });
}
window.bn.onVideos(function (l) {
  var more = l.length > vlist.length; vlist = l;
  updateVidBtn(); $("vid").classList.toggle("on", l.length > 0);
  if (more) toast("🎬 Video trovato! Premi il pulsante 🎬");
  renderVideos();
});
$("vid").onclick = function () { var open = !$("vpanel").classList.contains("hide"); PANELS.forEach(function (p) { $(p).classList.add("hide"); }); $("vpanel").classList.toggle("hide", open); renderVideos(); };
$("vclose").onclick = function () { $("vpanel").classList.add("hide"); };
$("vclear").onclick = function () {
  window.bn.vidClear().then(function (n) { toast(n ? "Elenco svuotato (" + n + ")" : "L'elenco è già vuoto"); });
};
$("vscan").onclick = function () {
  if (cur.home || !cur.ready) return;
  try { view.executeJavaScript("window.__bnScan&&window.__bnScan()"); } catch (e) {}
  toast("Scansione della pagina…");
};
// ---- download: una riga per ciascuno, con pausa / riprendi / annulla ----
var dls = {}; // id -> { id, name, pct, text, state: run|paused|done|err|canceled }
function activeDls() { return Object.keys(dls).filter(function (k) { var s = dls[k].state; return s === "run" || s === "paused" || s === "capture" || s === "saving"; }).length; }
function updateVidBtn() {
  $("vid").textContent = "🎬 " + vlist.length;
  updateDlBtn();
}
function renderDls() {
  var box = $("dlist"); box.innerHTML = "";
  var ids = Object.keys(dls).map(Number).sort(function (a, b) { return b - a; });
  if (ids.length) { var hd = document.createElement("div"); hd.className = "dh"; hd.textContent = "🎬 Video"; box.appendChild(hd); }
  updateDempty();
  ids.forEach(function (id) {
    var j = dls[id], r = document.createElement("div"); r.className = "drow " + j.state;
    var top = document.createElement("div"); top.className = "dtop";
    var nm = document.createElement("div"); nm.className = "dname"; nm.textContent = j.name; nm.title = j.name; top.appendChild(nm);
    function btn(label, title, fn) { var b = document.createElement("button"); b.textContent = label; b.title = title; b.onclick = fn; top.appendChild(b); }
    if (j.state === "capture") {
      var rates = [1, 2, 4, 8];
      btn("⏩ ×" + (j.rate || 1), "Velocità di riproduzione della pagina (più veloce = cattura più in fretta, senza audio)", function () {
        var n = rates[(rates.indexOf(j.rate || 1) + 1) % rates.length]; j.rate = n; window.bn.vidCtl(id, "speed:" + n); renderDls();
      });
      btn("⏹ Salva", "Ferma la cattura e salva il file", function () { j.state = "saving"; j.text = "Salvo il file…"; window.bn.vidCtl(id, "save"); renderDls(); updateVidBtn(); });
      btn("✕", "Annulla la cattura", function () { window.bn.vidCtl(id, "cancel"); });
    }
    if (j.boostable && (j.state === "run" || j.state === "paused")) {
      btn(j.boost ? "⚡ ON" : "⚡", "Boost: più richieste in parallelo per scaricare più in fretta (se il server rifiuta scende da solo)", function () {
        j.boost = !j.boost; window.bn.vidCtl(id, "boost:" + (j.boost ? 1 : 0)); renderDls();
      });
    }
    if (j.state === "run") btn("⏸", "Metti in pausa", function () { j.state = "paused"; window.bn.vidCtl(id, "pause"); renderDls(); updateVidBtn(); });
    if (j.state === "paused") btn("▶", "Riprendi", function () { j.state = "run"; window.bn.vidCtl(id, "resume"); renderDls(); updateVidBtn(); });
    if (j.state === "run" || j.state === "paused") btn("✕", "Annulla e cancella il file parziale", function () { window.bn.vidCtl(id, "cancel"); });
    if (j.state === "done") btn("📂", "Mostra nella cartella", function () { window.bn.vidCtl(id, "show"); });
    if (j.state === "done" || j.state === "err" || j.state === "canceled") btn("✕", "Togli dall'elenco", function () { window.bn.vidCtl(id, "remove"); delete dls[id]; renderDls(); });
    r.appendChild(top);
    var bar = document.createElement("div"); bar.className = "dbar"; var fill = document.createElement("i");
    fill.style.width = (j.state === "done" ? 100 : Math.max(j.pct, 0)) + "%"; bar.appendChild(fill); r.appendChild(bar);
    var tx = document.createElement("div"); tx.className = "dtxt";
    tx.textContent = j.state === "paused" ? "⏸ In pausa" + (j.pct >= 0 ? " · " + j.pct + "%" : "") : j.text;
    r.appendChild(tx); box.appendChild(r);
  });
}
window.bn.onDl(function (d) {
  if (!dls[d.id]) showPanel("dpanel"); // un download nuovo: apro subito il pannello, così si vede
  var j = dls[d.id] || (dls[d.id] = { id: d.id, name: d.name || "download", pct: 0, text: "parto", state: "run" });
  if (d.name) j.name = d.name;
  if (d.boostable) j.boostable = true;
  if (d.canceled) { j.state = "canceled"; j.text = "⛔ Annullato"; }
  else if (d.capture) { if (j.state !== "saving") j.state = "capture"; j.text = d.text; if (d.rate) j.rate = d.rate; }
  else if (d.saving) { j.state = "saving"; j.text = d.text; }
  else if (d.error) { j.state = "err"; j.text = "⚠ " + d.error; toast("Download non riuscito: " + d.error); }
  else if (d.done) { j.state = "done"; j.pct = 100; j.text = "✅ Salvato" + (d.note ? " — " + d.note : ""); toast("Scaricato: " + j.name + (d.note ? " — " + d.note : ""), d.note ? 7000 : 2200); }
  else {
    if (j.state === "paused") { if (d.pct >= 0) j.pct = d.pct; renderDls(); return; }
    if (d.pct >= 0) j.pct = d.pct;
    j.text = (d.pct >= 0 ? d.pct + "% · " : "") + d.text;
  }
  renderDls(); updateVidBtn();
});

// ---------------- pannelli: uno alla volta ----------------
var PANELS = ["ytpanel", "hpanel", "dpanel"];
function closePanels() { PANELS.forEach(function (p) { $(p).classList.add("hide"); }); $("vpanel").classList.add("hide"); }
function showPanel(id) { closePanels(); $(id).classList.remove("hide"); if (id === "hpanel") drawHist(); if (id === "dpanel") { renderFiles(); renderDls(); } }
function togglePanel(id) { var open = !$(id).classList.contains("hide"); if (open) closePanels(); else showPanel(id); }

// ---------------- download: file normali + video, un solo pannello ----------------
var files = {}; // id -> { id, name, path, total, got, state: run|paused|done|err|canceled, speed, risky, gone, err }
function fmtB(n) {
  if (!(n > 0)) return "0 B";
  var s = n < 1e3 ? n + " B" : n < 1e6 ? (n / 1e3).toFixed(0) + " KB" : n < 1e9 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + " MB" : (n / 1e9).toFixed(2) + " GB";
  return s.replace(".", ",");
}
function fileActive() { return Object.keys(files).filter(function (k) { var s = files[k].state; return s === "run" || s === "paused"; }).map(function (k) { return files[k]; }); }
function updateDlBtn() {
  var fa = fileActive(), n = fa.length + activeDls(), b = $("dl");
  var t = "⬇";
  if (n === 1 && fa.length === 1 && fa[0].total > 0) t += " " + Math.round(fa[0].got * 100 / fa[0].total) + "%";
  else if (n > 0) t += " " + n;
  b.textContent = t; b.classList.toggle("on", n > 0);
}
function updateDempty() {
  $("dempty").classList.toggle("hide", Object.keys(files).length > 0 || Object.keys(dls).length > 0);
}
function renderFiles() {
  var box = $("flist"); box.innerHTML = "";
  var list = Object.keys(files).map(function (k) { return files[k]; }).sort(function (a, b) { return b.start - a.start; });
  if (list.length) { var hd = document.createElement("div"); hd.className = "dh"; hd.textContent = "📄 File"; box.appendChild(hd); }
  list.forEach(function (f) {
    var r = document.createElement("div"); r.className = "drow " + f.state + (f.gone ? " gone" : "");
    var top = document.createElement("div"); top.className = "dtop";
    var nm = document.createElement("div"); nm.className = "dname"; nm.textContent = f.name; nm.title = f.name + "\n" + (f.url || ""); top.appendChild(nm);
    function btn(label, title, act) { var b = document.createElement("button"); b.textContent = label; b.title = title; b.onclick = function () { fileCtl(f, act); }; top.appendChild(b); }
    if (f.state === "run") btn("⏸", "Metti in pausa", "pause");
    if (f.state === "paused") btn("▶", "Riprendi", "resume");
    if (f.state === "run" || f.state === "paused") btn("✕", "Annulla e cancella il file parziale", "cancel");
    if (f.state === "done" && !f.gone && !f.risky) btn("↗", "Apri il file", "open");
    if (f.state === "done") btn("📂", f.risky ? "Mostra nella cartella (i programmi non li apro da qui)" : "Mostra nella cartella", "show");
    if (f.state === "done" || f.state === "err" || f.state === "canceled") btn("✕", "Togli dall'elenco (il file resta nella cartella)", "remove");
    r.appendChild(top);
    var pct = f.state === "done" ? 100 : f.total > 0 ? Math.min(100, Math.round(f.got * 100 / f.total)) : 0;
    var bar = document.createElement("div"); bar.className = "dbar"; var fill = document.createElement("i"); fill.style.width = pct + "%"; bar.appendChild(fill); r.appendChild(bar);
    var tx = document.createElement("div"); tx.className = "dtxt";
    if (f.state === "run") tx.textContent = (f.total > 0 ? pct + "% · " + fmtB(f.got) + " di " + fmtB(f.total) : fmtB(f.got)) + (f.speed > 0 ? " · " + fmtB(f.speed) + "/s" : "");
    else if (f.state === "paused") tx.textContent = "⏸ " + (f.err || "In pausa") + (f.total > 0 ? " · " + pct + "%" : "");
    else if (f.state === "done") tx.textContent = f.gone ? "⚠ Il file non c'è più nella cartella" : "✅ Salvato · " + fmtB(f.total || f.got) + (f.risky ? " · programma: non lo apro da qui" : "");
    else if (f.state === "canceled") tx.textContent = "⛔ Annullato";
    else tx.textContent = "⚠ " + (f.err || "Non riuscito");
    r.appendChild(tx);
    if (f.state === "done" && f.path) { var pp = document.createElement("div"); pp.className = "dpath"; pp.textContent = f.path; pp.title = f.path; r.appendChild(pp); }
    box.appendChild(r);
  });
  updateDempty(); updateDlBtn();
}
function fileCtl(f, act) {
  window.bn.filesCtl(f.id, act);
  if (act === "remove") { delete files[f.id]; renderFiles(); }
}
window.bn.onFile(function (r) {
  var prev = files[r.id];
  files[r.id] = r;
  if (!prev && r.state === "run") { showPanel("dpanel"); toast("⬇ Scarico " + r.name); }
  else if (prev && prev.state !== "done" && r.state === "done") toast("Scaricato: " + r.name);
  else if (prev && prev.state !== "err" && r.state === "err") toast("Download non riuscito: " + r.name, 4000);
  renderFiles();
});
$("dl").onclick = function () { togglePanel("dpanel"); };
$("dx").onclick = closePanels;
$("dfolder").onclick = function () { window.bn.filesCtl("", "folder"); };
$("dclear").onclick = function () {
  window.bn.filesCtl("", "clear");
  Object.keys(files).forEach(function (k) { var s = files[k].state; if (s !== "run" && s !== "paused") delete files[k]; });
  Object.keys(dls).forEach(function (k) { var s = dls[k].state; if (s === "done" || s === "err" || s === "canceled") { window.bn.vidCtl(+k, "remove"); delete dls[k]; } });
  renderFiles(); renderDls(); updateVidBtn();
};
window.bn.filesList().then(function (l) { l.forEach(function (r) { files[r.id] = r; }); renderFiles(); });

// ---------------- cronologia ----------------
var histSeq = 0;
function two(n) { return ("0" + n).slice(-2); }
function dayLabel(ts) {
  var d = new Date(ts), n = new Date();
  var a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), b = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  var diff = Math.round((b - a) / 864e5);
  if (diff === 0) return "Oggi"; if (diff === 1) return "Ieri";
  var o = { weekday: "long", day: "numeric", month: "long" }; if (d.getFullYear() !== n.getFullYear()) o.year = "numeric";
  return d.toLocaleDateString("it-IT", o);
}
function drawHist() {
  var q = $("hsearch").value, my = ++histSeq;
  $("hon").checked = cfg.histOff !== true;
  window.bn.histList(q, 400).then(function (l) {
    if (my !== histSeq) return; // è già partita una ricerca più recente
    var box = $("hlist"); box.innerHTML = "";
    if (!l.length) { var e = document.createElement("div"); e.className = "yempty"; e.textContent = q ? "Nessun risultato." : "La cronologia è vuota."; box.appendChild(e); return; }
    var lastDay = "";
    l.forEach(function (e) {
      var dl = dayLabel(e.ts);
      if (dl !== lastDay) { var h = document.createElement("div"); h.className = "hday"; h.textContent = dl; box.appendChild(h); lastDay = dl; }
      var r = document.createElement("div"); r.className = "hrow"; r.title = e.u;
      var i = document.createElement("div"); i.className = "hi";
      var t = document.createElement("div"); t.className = "ht"; t.textContent = e.t || hostName(e.u);
      var u = document.createElement("div"); u.className = "hu"; u.textContent = e.u;
      i.appendChild(t); i.appendChild(u);
      var tm = document.createElement("span"); tm.className = "hh"; var d = new Date(e.ts); tm.textContent = two(d.getHours()) + ":" + two(d.getMinutes());
      var x = document.createElement("i"); x.textContent = "✕"; x.title = "Togli dalla cronologia";
      x.onclick = function (ev) { ev.stopPropagation(); window.bn.histDel(e.ts, e.u).then(drawHist); };
      r.onclick = function (ev) { if (ev.ctrlKey || ev.metaKey) { newTab(e.u, false); toast("Aperto in una nuova scheda"); } else { closePanels(); go(e.u); } };
      r.onauxclick = function (ev) { if (ev.button === 1) { ev.preventDefault(); newTab(e.u, false); toast("Aperto in una nuova scheda"); } };
      r.appendChild(i); r.appendChild(tm); r.appendChild(x); box.appendChild(r);
    });
  });
}
var hsT;
$("hsearch").oninput = function () { clearTimeout(hsT); hsT = setTimeout(drawHist, 150); };
$("hsearch").onkeydown = function (e) { e.stopPropagation(); if (e.key === "Escape") closePanels(); };
$("hist").onclick = function () { togglePanel("hpanel"); if (!$("hpanel").classList.contains("hide")) $("hsearch").focus(); };
$("hx").onclick = closePanels;
$("hon").onchange = function () { cfg.histOff = !$("hon").checked; window.bn.setCfg({ histOff: cfg.histOff }); toast(cfg.histOff ? "Cronologia spenta: non salvo più le pagine" : "Cronologia accesa"); };
// cancellazione con doppio clic (il primo chiede conferma)
function sureBtn(id, label, fn) {
  var b = $(id), tm;
  b.onclick = function () {
    if (b.classList.contains("sure")) { clearTimeout(tm); b.classList.remove("sure"); b.textContent = label; fn(); return; }
    b.classList.add("sure"); b.textContent = "Sicuro? Clic di nuovo";
    tm = setTimeout(function () { b.classList.remove("sure"); b.textContent = label; }, 3000);
  };
}
sureBtn("hc_hour", "Cancella l'ultima ora", function () { window.bn.histClear("hour").then(function (n) { toast("Tolte " + n + " voci"); drawHist(); }); });
sureBtn("hc_today", "Cancella oggi", function () { window.bn.histClear("today").then(function (n) { toast("Tolte " + n + " voci"); drawHist(); }); });
sureBtn("hc_all", "Cancella tutto", function () { window.bn.histClear("all").then(function (n) { toast("Cronologia cancellata (" + n + " voci)"); drawHist(); }); });

// ---- log di debug ----
var logOn = false, logTa = $("vlog");
function logScroll() { logTa.scrollTop = logTa.scrollHeight; }
$("vlogbtn").onclick = function () {
  logOn = !logOn; $("vlogbox").classList.toggle("hide", !logOn);
  if (logOn) window.bn.dbgGet().then(function (t) { logTa.value = t; logScroll(); });
};
window.bn.onDbg(function (l) {
  if (!logOn) return;
  var atEnd = logTa.scrollTop + logTa.clientHeight >= logTa.scrollHeight - 30;
  logTa.value += (logTa.value ? "\n" : "") + l;
  if (atEnd) logScroll();
});
$("vcopy").onclick = function () { logTa.select(); try { document.execCommand("copy"); toast("Log copiato"); } catch (e) { toast("Selezionato: premi Ctrl+C"); } };
$("vlogfile").onclick = function () { window.bn.dbgOpen(); };

window.bn.onPlayer(function (on) { document.body.classList.toggle("player", on); window.bn.fullscreen(on); });

// ---------------- scorciatoie (anche quando il focus è dentro la pagina) ----------------
function shortcut(c) {
  var m = /^ctrl\+(\d)$/.exec(c);
  if (m) { var t = +m[1] === 9 ? tabs[tabs.length - 1] : tabs[+m[1] - 1]; if (t) select(t); return true; }
  switch (c) {
    case "ctrl+t": newTab(null, true); addr.focus(); return true;
    case "ctrl+w": closeTab(cur); return true;
    case "ctrl+tab": select(tabs[(tabs.indexOf(cur) + 1) % tabs.length]); return true;
    case "ctrl+shift+tab": select(tabs[(tabs.indexOf(cur) - 1 + tabs.length) % tabs.length]); return true;
    case "ctrl+l": addr.focus(); addr.select(); return true;
    case "ctrl+d": $("fav").click(); return true;
    case "ctrl+shift+p": doPip(); return true;
    case "ctrl+shift+b": cfg.favbar = cfg.favbar === false; save(); return true;
    case "ctrl+j": $("vid").click(); return true;
    case "ctrl+shift+j": togglePanel("dpanel"); return true;
    case "ctrl+h": if (IS_MAC) return false; togglePanel("hpanel"); if (!$("hpanel").classList.contains("hide")) $("hsearch").focus(); return true;
    case "ctrl+y": if (!IS_MAC) return false; togglePanel("hpanel"); if (!$("hpanel").classList.contains("hide")) $("hsearch").focus(); return true;
    case "ctrl+shift+r": $("rec").click(); return true;
    case "f5": if (!cur.home) view.reload(); return true;
    case "ctrl+f5": hardReload(); return true;
    case "ctrl+shift+delete": var rb = $("reload").getBoundingClientRect(); sessMenu(rb.left, rb.bottom + 4); return true;
    case "alt+arrowleft": if (!cur.home) view.goBack(); return true;
    case "alt+arrowright": if (!cur.home) view.goForward(); return true;
  }
  return false;
}
window.bn.onShortcut(shortcut);
document.addEventListener("keydown", function (e) {
  var c = (e.ctrlKey || (IS_MAC && e.metaKey) ? "ctrl+" : "") + (e.shiftKey ? "shift+" : "") + (e.altKey ? "alt+" : "") + e.key.toLowerCase();
  if (c === "ctrl+shift+r") return; // lo gestisce rec.js
  if (c === "escape" && PANELS.some(function (p) { return !$(p).classList.contains("hide"); })) { closePanels(); return; }
  if (shortcut(c)) e.preventDefault();
});

var startUrl = (new URLSearchParams(location.search)).get("url");
newTab(startUrl && /^https?:/i.test(startUrl) ? startUrl : null, true);
window.bn.getCfg().then(function (c) {
  cfg.favs = c.favs || []; cfg.blockJump = c.blockJump !== false; cfg.favbar = c.favbar !== false; cfg.twitch = c.twitchAdblock !== false; cfg.histOff = c.histOff === true; if (Array.isArray(c.autoPip)) cfg.autoPip = c.autoPip;
  drawJump(); drawTw(); drawTiles(); drawFavBar(); refreshNav();
});

// edizione demo: badge sempre visibile + avviso chiaro nel pannello video
(window.bn.edition ? window.bn.edition() : Promise.resolve(null)).then(function (e) {
  if (!e || !e.demo) return;
  window.EDITION = e;
  document.title = "Browserino Demo";
  var b = $("demo"); b.classList.remove("hide");
  b.onclick = function () { window.bn.buy().then(function (ok) { if (!ok) toast("La versione completa sarà disponibile a breve.", 4000); }); };
  var v = $("vdemo"); v.classList.remove("hide");
  v.textContent = "Versione demo: i download salvano l'" + Math.round(e.fraction * 100) + "% del video (senza il finale) e REC registra al massimo " + (e.recSecs / 60) + " minuti. La versione completa non ha limiti.";
});
