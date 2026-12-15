/**
 * Welcome screen wiring (extracted from app.js).
 * Runs at deferred-script top level so the welcome screen stays
 * interactive even if the backend bridge is slow or init() is cut short.
 */
(function () {
  "use strict";

// -- Welcome buttons + deferred external links -----------
// Wired at the top level (not inside the async init) so the welcome screen
// stays interactive even if the backend bridge is slow or init() is cut
// short. Handlers look elements up lazily on each click.
window.__checkUpdateId = 0;
  (function wireWelcome() {
    function hideOnboarding() {
      const ob = document.getElementById("welcome-onboarding");
      if (ob) ob.classList.add("hidden");
    }
    const closeBtn = document.getElementById("welcome-close");
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        // Closing the onboarding always dismisses it permanently � no need for
        // a separate "Don't show again" checkbox on the main screen.
        if (window.__TAURI__ && window.__TAURI__.invoke) {
          window.__TAURI__
            .invoke("save_settings", { settings: { welcome_dismissed: true } })
            .catch(function () {});
        }
        hideOnboarding();
      });
    }
    const scanBtn = document.getElementById("welcome-scan-btn");
    if (scanBtn) {
      scanBtn.addEventListener("click", function () {
        if (!window.__TAURI__ || !window.__TAURI__.invoke) return;
        window.__TAURI__
          .invoke("get_home_dir")
          .then(function (home) {
            const path = typeof home === "string" ? home : (home && home.data) || "";
            const sp = document.getElementById("scan-path");
            if (path && sp) sp.value = path;
            const btn = document.getElementById("btn-scan");
            if (btn) btn.click();
          })
          .catch(function () {
            const btn = document.getElementById("btn-scan");
            if (btn) btn.click();
          });
      });
    }
    const browseBtn = document.getElementById("welcome-browse-btn");
    if (browseBtn) {
      browseBtn.addEventListener("click", function () {
        const btn = document.getElementById("btn-browse");
        if (btn) btn.click();
      });
    }
    const aboutBtn = document.getElementById("welcome-about-btn");
    if (aboutBtn) {
      aboutBtn.addEventListener("click", function () {
        const ov = document.getElementById("about-overlay");
        if (ov) ov.classList.add("active");
      });
    }
     // Auto-hide the onboarding banner when the user dismissed it before �
     // done here (not only inside async init) so it never comes back.
     if (window.__TAURI__ && window.__TAURI__.invoke) {
       window.__TAURI__.invoke("load_settings", {}).then(function (s) {
         if (s && s.welcome_dismissed) hideOnboarding();
         // Apply configurable welcome-page URLs from settings.
         const urlKeys = [
           { key: "welcome_star_url", sel: '[data-i18n="welcome.star"]' },
           { key: "welcome_fork_url", sel: '[data-i18n="welcome.fork"]' },
           { key: "welcome_store_url", sel: '[data-i18n="welcome.store"]' },
         ];
         urlKeys.forEach(function (item) {
           if (s && s[item.key]) {
             document.querySelectorAll(item.sel).forEach(function (el) {
               el.setAttribute("data-open-url", s[item.key]);
             });
           }
         });
       }).catch(function () {});
     }
    // Deferred external links ([data-open-url]) � welcome star/fork/store,
    // About-screen links, etc.
    function openDataUrl(t) {
      const url = t && t.getAttribute ? t.getAttribute("data-open-url") : "";
      if (!url) return;
      if (window.__TAURI__ && window.__TAURI__.invoke) {
        window.__TAURI__.invoke("open_url", { url: url }).catch(function () {});
      }
    }
    document.addEventListener("click", function (ev) {
      const t = ev.target && ev.target.closest ? ev.target.closest("[data-open-url]") : null;
      if (!t) return;
      ev.preventDefault();
      openDataUrl(t);
    });
    // Keyboard: Enter/Space activates a [data-open-url] element like a link.
    document.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      const t = ev.target && ev.target.closest ? ev.target.closest("[data-open-url]") : null;
      if (!t) return;
      ev.preventDefault();
      openDataUrl(t);
    });
    // Non-anchor [data-open-url] elements (welcome star/fork/store) become
    // focusable so they are reachable and usable by keyboard.
    document.querySelectorAll("[data-open-url]").forEach(function (el) {
      if (el.tagName && el.tagName.toLowerCase() !== "a") {
        el.setAttribute("role", "link");
        el.setAttribute("tabindex", "0");
      }
    });
  })();
})();
