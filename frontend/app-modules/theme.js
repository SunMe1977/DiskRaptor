(function () {
  "use strict";
  window.app = window.app || {};

  /**
 * Initialize the theme module: wire the theme toggle, diagram theme
 * buttons, and language selector.
 * @param {Function} getSetting - Async function (key, fallback) → value.
 * @param {Function} setSetting - Async function (key, value) → void.
 */
window.app.initTheme = async function (getSetting, setSetting) {
    // ── Theme toggle ───────────────────────────────────────
    const btnTheme = document.getElementById("btn-theme");
    // Single place that reflects the applied theme on the toggle button:
    // icon, tooltip, and aria-pressed (pressed = light theme is active) so
    // assistive tech announces the current state, not just the action.
    function reflectThemeOnToggle(isLight) {
      btnTheme.textContent = isLight ? "\u2600" : "\u263E";
      btnTheme.title = isLight ? "Switch to dark mode" : "Switch to light mode";
      btnTheme.setAttribute("aria-pressed", isLight ? "true" : "false");
    }
    // Fresh installs default to dark mode (settings fall back to "dark").
    getSetting("theme", "dark").then(function (savedTheme) {
      if (savedTheme === undefined || savedTheme === null) savedTheme = "dark";
      let isLight = false;
      if (savedTheme === "auto") {
        isLight = window.matchMedia("(prefers-color-scheme: light)").matches;
      } else if (savedTheme === "light") {
        isLight = true;
      }
      if (isLight) {
        document.body.classList.add("light-theme");
      } else {
        document.body.classList.remove("light-theme");
      }
      reflectThemeOnToggle(isLight);
    });
    btnTheme.addEventListener("click", function () {
      const isLight = document.body.classList.toggle("light-theme");
      setSetting("theme", isLight ? "light" : "dark");
      reflectThemeOnToggle(isLight);
    });

    getSetting("language", "auto").then(function (savedLang) {
      if (savedLang && savedLang !== "auto" && window.I18N) {
        window.I18N.setLocale(savedLang);
      }
    });

    // ── Diagram theme buttons ─────────────────────────────
    const themeHint = document.getElementById("theme-hint");
    if (themeHint) {
      themeHint.textContent = (window.__ || function (s) { return s; })("diagram.theme_hint");
    }
    function applyDiagramTheme(theme) {
      document.querySelectorAll(".theme-btn").forEach(function (b) {
        b.style.borderColor = "transparent";
      });
      const btn = document.querySelector(
        '.theme-btn[data-theme="' + theme + '"]',
      );
      if (btn) btn.style.borderColor = "#fff";
      const d = window.__diagram;
      if (d && typeof d.setTheme === "function") d.setTheme(theme);
    }
    document.querySelectorAll(".theme-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const theme = this.dataset.theme;
        applyDiagramTheme(theme);
        setSetting("diagram_theme", theme);
      });
    });
    // Default diagram style on fresh install: "fairy". The diagram instance
    // is created shortly after initTheme runs; observe once instead of polling.
    getSetting("diagram_theme", "fairy").then(function (saved) {
      const valid = ["default", "forest", "desert", "ice", "fairy"];
      const theme = valid.indexOf(saved) >= 0 ? saved : "fairy";
      const obs = new MutationObserver(function () {
        if (window.__diagram) {
          applyDiagramTheme(theme);
          obs.disconnect();
        }
      });
      obs.observe(window, { childList: true, subtree: true });
      // Fallback: check immediately in case __diagram already exists.
      if (window.__diagram) {
        applyDiagramTheme(theme);
        obs.disconnect();
      }
    });
  };
})();
