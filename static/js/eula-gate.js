/*
 * WNYTQ-IP EULA gate
 * Include in the <head> of every page:
 *   <script src="/static/js/eula-gate.js"></script>
 *
 * Behaviour:
 *  - Fetches the current EULA and hashes it (MD5).
 *  - If the visitor has accepted that exact version, the page loads normally.
 *  - Otherwise the page is blurred/locked and a full-screen overlay asks them
 *    to accept. Declining sends them away. Changing the EULA text changes the
 *    hash, so everyone is asked to accept again automatically.
 *  - If the EULA can't be loaded, access stays blocked (with a Retry button).
 *
 * When access is granted the event "wnytq-eula-accepted" fires on document
 * and window.WNYTQ_EULA_OK is set to true.
 */
(function () {
  "use strict";

  var EULA_URL    = "https://files.untitledmanifoldguy.com/wnytq/WNYTQ-IP_EULA.md";
  var STORAGE_KEY = "wnytq_eula_accepted_md5";
  var DECLINE_URL = "https://www.google.com";
  var MD5_SRC     = "https://cdnjs.cloudflare.com/ajax/libs/blueimp-md5/2.19.0/js/md5.min.js";
  var MARKED_SRC  = "https://cdnjs.cloudflare.com/ajax/libs/marked/9.1.6/marked.min.js";

  var root = document.documentElement;
  var overlay = null;
  var currentHash = null;
  var unlocked = false;

  window.WNYTQ_EULA_OK = false;

  /* ---------- styles (injected immediately so the page never flashes) ---------- */
  root.classList.add("eula-pending");

  var css = document.createElement("style");
  css.id = "wnytq-eula-style";
  css.textContent =
    "html.eula-pending body{visibility:hidden!important}" +
    "html.eula-locked,html.eula-locked body{overflow:hidden!important}" +
    "html.eula-locked body{filter:blur(6px);pointer-events:none;user-select:none;-webkit-user-select:none}" +
    "#wnytq-eula-overlay{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;" +
    "justify-content:center;background:rgba(0,0,0,.65);font-family:'IBM Plex Sans',sans-serif}" +
    "#wnytq-eula-box{background:#fff;color:#222;max-width:520px;width:90%;padding:24px;border-radius:10px;" +
    "box-shadow:0 10px 40px rgba(0,0,0,.5);box-sizing:border-box}" +
    "#wnytq-eula-box h3{margin:0 0 4px}" +
    "#wnytq-eula-updated{font-size:12px;color:#888;margin:0 0 12px}" +
    "#wnytq-eula-body{max-height:260px;overflow:auto;font-size:13px;color:#444;border:1px solid #ddd;" +
    "padding:10px;margin-bottom:14px;line-height:1.5}" +
    "#wnytq-eula-actions{text-align:right}" +
    "#wnytq-eula-actions button{font:inherit;cursor:pointer;padding:8px 16px;border-radius:4px}" +
    "#wnytq-eula-decline,#wnytq-eula-retry{margin-right:8px;background:#f1f3f4;border:1px solid #ccc;color:#222}" +
    "#wnytq-eula-agree{background:#1a73e8;color:#fff;border:none}" +
    "#wnytq-eula-agree:disabled{opacity:.5;cursor:not-allowed}";
  (document.head || root).appendChild(css);

  /* ---------- helpers ---------- */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error("Failed to load " + src)); };
      (document.head || root).appendChild(s);
    });
  }

  function extractUpdatedLine(text) {
    var m = text.match(/Last Updated:\s*([^\n*]+)/i);
    return m ? m[1].trim() : "unknown";
  }

  function el(id) { return document.getElementById(id); }

  /* ---------- overlay ---------- */
  function buildOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.id = "wnytq-eula-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "wnytq-eula-title");
    overlay.innerHTML =
      '<div id="wnytq-eula-box">' +
        '<h3 id="wnytq-eula-title">WNYTQ-IP End User License Agreement</h3>' +
        '<p id="wnytq-eula-updated">Loading…</p>' +
        '<div id="wnytq-eula-body">Loading agreement…</div>' +
        '<div id="wnytq-eula-actions">' +
          '<button type="button" id="wnytq-eula-retry" style="display:none">Retry</button>' +
          '<button type="button" id="wnytq-eula-decline">Decline</button>' +
          '<button type="button" id="wnytq-eula-agree" disabled>I agree</button>' +
        '</div>' +
      '</div>';
    // Attached to <html>, not <body>, so hiding/blurring the body never affects it.
    root.appendChild(overlay);

    el("wnytq-eula-decline").addEventListener("click", function () {
      window.location.href = DECLINE_URL;
    });
    el("wnytq-eula-agree").addEventListener("click", accept);
    el("wnytq-eula-retry").addEventListener("click", function () {
      el("wnytq-eula-retry").style.display = "none";
      el("wnytq-eula-updated").textContent = "Loading…";
      el("wnytq-eula-body").textContent = "Loading agreement…";
      check();
    });
    return overlay;
  }

  function lock() {
    unlocked = false;
    root.classList.remove("eula-pending");
    root.classList.add("eula-locked");
    function inertBody() { if (document.body) document.body.setAttribute("inert", ""); }
    inertBody();
    document.addEventListener("DOMContentLoaded", inertBody);
    buildOverlay();
  }

  function unlock() {
    unlocked = true;
    root.classList.remove("eula-pending", "eula-locked");
    if (document.body) document.body.removeAttribute("inert");
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    window.WNYTQ_EULA_OK = true;
    document.dispatchEvent(new CustomEvent("wnytq-eula-accepted"));
  }

  function accept() {
    if (!currentHash) return;
    try { localStorage.setItem(STORAGE_KEY, currentHash); } catch (e) { /* private mode: accept for this view only */ }
    unlock();
  }

  /* ---------- main check ---------- */
  function check() {
    Promise.all([loadScript(MD5_SRC), loadScript(MARKED_SRC)])
      .then(function () { return fetch(EULA_URL, { cache: "no-store" }); })
      .then(function (res) {
        if (!res.ok) throw new Error("Fetch failed: " + res.status);
        return res.text();
      })
      .then(function (text) {
        currentHash = window.md5(text);
        var accepted = null;
        try { accepted = localStorage.getItem(STORAGE_KEY); } catch (e) {}
        if (accepted === currentHash) { unlock(); return; }

        lock();
        el("wnytq-eula-updated").textContent = "Last updated: " + extractUpdatedLine(text);
        el("wnytq-eula-body").innerHTML = window.marked.parse(text);
        el("wnytq-eula-agree").disabled = false;
      })
      .catch(function () {
        lock();
        el("wnytq-eula-updated").textContent = "Could not load agreement.";
        el("wnytq-eula-body").innerHTML =
          'Unable to load the latest terms. Please check your connection and retry, or read the ' +
          '<a href="' + EULA_URL + '" target="_blank" rel="noopener">full agreement here</a>. ' +
          'You must accept the agreement to use this site.';
        el("wnytq-eula-agree").disabled = true;
        el("wnytq-eula-retry").style.display = "";
      });
  }

  /* ---------- tamper guard: put the gate back if it's removed from the DOM ---------- */
  new MutationObserver(function () {
    if (unlocked) return;
    if (!root.classList.contains("eula-pending") && !root.classList.contains("eula-locked")) {
      root.classList.add("eula-locked");
    }
    if (overlay && !overlay.parentNode) root.appendChild(overlay);
    if (!document.getElementById("wnytq-eula-style")) (document.head || root).appendChild(css);
  }).observe(root, { childList: true, attributes: true, attributeFilter: ["class"] });

  check();
})();
