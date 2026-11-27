// Corpo di una funzione function(S){...}: gira DENTRO le pagine di youtube.com (mondo della pagina).
// S = { on, opts:{shorts,ads,extra,chips,home,related,comments,endcards,autoplay}, only, chans:[{key,id,name}] }
// Scritto da zero per Browserino. YouTube cambia spesso i nomi interni: se un filtro smette di funzionare, i selettori sono qui sotto.
(function (S) {
  if (window.__bnYT) { window.__bnYT.set(S); return; }
  var st = S || {}, styleEl = null, pending = null, autoT = null;

  var ITEMS = "ytd-rich-item-renderer,ytd-video-renderer,ytd-compact-video-renderer,ytd-grid-video-renderer,ytd-playlist-renderer," +
    "ytd-compact-playlist-renderer,ytd-compact-radio-renderer,ytd-radio-renderer,ytd-channel-renderer,yt-lockup-view-model,ytd-reel-item-renderer";
  var CHAN_A = 'a[href^="/@"],a[href^="/channel/"],a[href^="/c/"],a[href^="/user/"]';
  var CHAN_NAME = "ytd-channel-name a,ytd-channel-name,#channel-name a,#channel-name,.yt-content-metadata-view-model-wiz__metadata-text";
  var CHAN_PAGE = /^\/(@|channel\/|c\/|user\/|playlist)/;

  function norm(x) { return String(x == null ? "" : x).trim().toLowerCase(); }
  function keyOf(href) {
    try {
      var p = decodeURIComponent(String(href || "").split(/[?#]/)[0]);
      var m = p.match(/^\/(@[^\/]+|channel\/[^\/]+|c\/[^\/]+|user\/[^\/]+)/);
      return m ? m[1].toLowerCase() : "";
    } catch (e) { return ""; }
  }

  // ---- 1) pulizia con regole CSS ----
  function buildCss() {
    if (!st.on) return "";
    var o = st.opts || {}, r = ["[data-bn-hide]{display:none!important}"];
    function hide(list) { r.push(list.join(",") + "{display:none!important}"); }
    if (o.shorts) hide([
      "ytd-reel-shelf-renderer", "ytd-rich-shelf-renderer[is-shorts]", "ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts])",
      "ytd-rich-section-renderer:has(a[href^='/shorts/'])", "ytd-guide-entry-renderer:has(a[title='Shorts'])", "ytd-mini-guide-entry-renderer[aria-label='Shorts']",
      "ytd-video-renderer:has(a[href^='/shorts/'])", "ytd-rich-item-renderer:has(a[href^='/shorts/'])", "ytd-compact-video-renderer:has(a[href^='/shorts/'])",
      "yt-lockup-view-model:has(a[href^='/shorts/'])", "ytm-shorts-lockup-view-model", "ytm-shorts-lockup-view-model-v2", "grid-shelf-view-model:has(a[href^='/shorts/'])"]);
    if (o.ads) hide([
      "ytd-ad-slot-renderer", "ytd-in-feed-ad-layout-renderer", "ytd-banner-promo-renderer", "ytd-statement-banner-renderer", "ytd-brand-video-singleton-renderer",
      "ytd-brand-video-shelf-renderer", "#masthead-ad", "ytd-display-ad-renderer", "ytd-promoted-sparkles-web-renderer", "ytd-promoted-video-renderer",
      "ytd-primetime-promo-renderer", "ytd-companion-slot-renderer", "#player-ads", "ytd-merch-shelf-renderer", "ytd-rich-item-renderer:has(ytd-ad-slot-renderer)"]);
    if (o.extra) hide([
      "ytd-browse[page-subtype='home'] ytd-rich-section-renderer", "ytd-search ytd-shelf-renderer", "ytd-search ytd-horizontal-card-list-renderer",
      "ytd-search ytd-reel-shelf-renderer", "ytd-search ytd-search-pyv-renderer", "ytd-post-renderer", "ytd-backstage-post-thread-renderer"]);
    if (o.chips) hide(["ytd-feed-filter-chip-bar-renderer", "ytd-browse[page-subtype='home'] #chips-wrapper"]);
    if (o.home) hide(["ytd-browse[page-subtype='home'] ytd-rich-grid-renderer"]);
    if (o.related) hide(["ytd-watch-next-secondary-results-renderer", "#related"]);
    if (o.comments) hide(["ytd-comments#comments", "#comments"]);
    if (o.endcards) hide([".ytp-ce-element", ".ytp-endscreen-content", ".ytp-ce-covering-overlay", ".ytp-suggested-action", ".ytp-cards-teaser", ".videowall-endscreen"]);
    r.push("#bn-yt-home{margin:24px auto;max-width:900px;padding:18px 22px;border-radius:14px;background:var(--yt-spec-badge-chip-background,#2226);color:var(--yt-spec-text-primary,#fff);font:14px/1.5 Roboto,Arial,sans-serif}" +
      "#bn-yt-home h2{margin:0 0 6px;font-size:20px}#bn-yt-home p{margin:0 0 12px;opacity:.75}" +
      "#bn-yt-home a{display:inline-block;margin:0 8px 8px 0;padding:7px 14px;border-radius:18px;background:var(--yt-spec-button-chip-background-hover,#fff3);color:inherit;text-decoration:none}" +
      "#bn-yt-home a:hover{background:var(--yt-spec-10-percent-layer,#fff5)}");
    return r.join("\n");
  }
  function ensureStyle() {
    if (!styleEl) {
      var p = document.head || document.documentElement; if (!p) return false;
      styleEl = document.createElement("style"); styleEl.id = "bn-yt-style"; p.appendChild(styleEl);
    }
    var css = buildCss(); if (styleEl.textContent !== css) styleEl.textContent = css;
    return true;
  }

  // ---- 2) "solo i canali che scelgo" ----
  function allowed(key, name) {
    var c = st.chans || [];
    for (var i = 0; i < c.length; i++) {
      var e = c[i], ek = norm(e.key), eid = norm(e.id);
      if (key && (key === ek || (eid && key === "channel/" + eid))) return true;
      if (name && e.name && norm(name) === norm(e.name)) return true;
    }
    return false;
  }
  // true = tienilo, false = nascondilo, null = non ancora disegnato
  function judge(el) {
    var a = el.querySelector(CHAN_A), key = a ? keyOf(a.getAttribute("href")) : "";
    var nm = el.querySelector(CHAN_NAME), name = nm ? nm.textContent.trim() : "";
    if (!key && !name) return el.querySelector('a[href^="/watch"],a[href^="/playlist"],a[href^="/shorts"]') ? false : null;
    return allowed(key, name);
  }
  function clearHidden() { var l = document.querySelectorAll("[data-bn-hide]"); for (var i = 0; i < l.length; i++) l[i].removeAttribute("data-bn-hide"); }

  function banner() {
    var b = document.getElementById("bn-yt-home");
    var host = document.querySelector("ytd-browse[page-subtype='home']");
    if (!(st.on && st.only) || !host || location.pathname !== "/") { if (b) b.remove(); return; }
    var sig = JSON.stringify(st.chans || []);
    if (b && b.__sig === sig) { if (b.parentNode !== host) host.insertBefore(b, host.firstChild); return; }
    if (b) b.remove();
    b = document.createElement("div"); b.id = "bn-yt-home"; b.__sig = sig;
    var h = document.createElement("h2"); h.textContent = "Solo i canali che hai scelto"; b.appendChild(h);
    var p = document.createElement("p"); b.appendChild(p);
    var c = st.chans || [];
    if (!c.length) p.textContent = "La lista è vuota: apri un video o un canale e, dal pulsante 🧹 YT di Browserino, premi «Ammetti questo canale».";
    else {
      p.textContent = "La home di YouTube consiglia cose a caso, quindi qui trovi direttamente i tuoi canali:";
      c.forEach(function (e) {
        var path = e.key && e.key.charAt(0) === "@" ? "/" + e.key : (e.key ? "/" + e.key : (e.id ? "/channel/" + e.id : ""));
        if (!path) return;
        var a = document.createElement("a"); a.href = path + "/videos"; a.textContent = e.name || e.key; b.appendChild(a);
      });
    }
    host.insertBefore(b, host.firstChild);
  }

  function scan() {
    pending = null;
    if (!ensureStyle()) return;
    // link /shorts/ -> player normale
    if (st.on && st.opts && st.opts.shorts) {
      var m = location.pathname.match(/^\/shorts\/([\w-]{6,})/);
      if (m) { location.replace("/watch?v=" + m[1]); return; }
    }
    banner();
    if (!(st.on && st.only)) { clearHidden(); return; }
    if (CHAN_PAGE.test(location.pathname)) { clearHidden(); return; } // sei dentro un canale/playlist che hai aperto tu
    var list = document.querySelectorAll(ITEMS);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.parentElement && el.parentElement.closest(ITEMS)) continue; // decide il contenitore esterno
      if (el.closest("ytd-playlist-panel-renderer")) continue;
      var r = judge(el);
      if (r === null) continue;
      if (r) el.removeAttribute("data-bn-hide"); else el.setAttribute("data-bn-hide", "1");
    }
  }
  function schedule() { if (!pending) pending = setTimeout(scan, 120); }

  function channel() {
    var path = location.pathname, key = "", name = "", id = "";
    var m = path.match(/^\/(@[^\/]+|channel\/[^\/]+|c\/[^\/]+|user\/[^\/]+)/);
    if (m) {
      key = keyOf(path); var og = document.querySelector('meta[property="og:title"]'); name = og ? og.getAttribute("content") || "" : "";
      var raw = path.match(/^\/channel\/([^\/]+)/); if (raw) id = raw[1];
    } else if (path === "/watch") {
      var a = document.querySelector("ytd-watch-metadata ytd-video-owner-renderer a[href^='/@'],#owner a[href^='/@'],ytd-video-owner-renderer a[href^='/channel/'],#owner a[href^='/channel/']");
      if (a) { key = keyOf(a.getAttribute("href")); var rr = (a.getAttribute("href") || "").match(/^\/channel\/([^\/?#]+)/); if (rr) id = rr[1]; }
      var n = document.querySelector("ytd-watch-metadata ytd-channel-name a,#owner ytd-channel-name a,ytd-video-owner-renderer ytd-channel-name a");
      name = n ? n.textContent.trim() : "";
    }
    if (!key && !name) return null;
    return { key: key, id: id, name: name };
  }

  function autoplayOff() {
    if (!(st.on && st.opts && st.opts.autoplay)) return;
    var b = document.querySelector(".ytp-autonav-toggle-button[aria-checked='true']"); if (b) b.click();
  }

  window.__bnYT = {
    set: function (n) { st = n || {}; ensureStyle(); schedule(); },
    channel: channel, scan: scan
  };
  try { new MutationObserver(schedule).observe(document, { childList: true, subtree: true }); } catch (e) {}
  window.addEventListener("yt-navigate-finish", schedule, true);
  window.addEventListener("DOMContentLoaded", schedule);
  autoT = setInterval(autoplayOff, 2000);
  scan();
})(s);
