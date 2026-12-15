/**
 * Shared human-readable size / speed formatting.
 * Kept in one place so every module uses identical output
 * (mirrors the Rust `format_size` helper in scanner/tree.rs).
 */
(function () {
  // Guarantee the i18n translator exists early so modules never have to guard
  // with `window.__ || function(s){return s;}`.
  if (typeof window.__ !== "function") {
    window.__ = function (s) { return s; };
  }

  /**
   * Format a byte count as a human-readable size string.
   * @param {number} bytes - The byte count
   * @returns {string} Formatted size string (e.g. "1.50 MB")
   */
  function fmtSize(bytes) {
    // Non-finite input (NaN/Infinity from a bad backend payload) must not
    // render as "NaN B" / "Infinity PB".
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
    let i = Math.min(
      Math.floor(Math.log(bytes) / Math.log(1024)),
      units.length - 1,
    );
    let v = bytes / Math.pow(1024, i);
    // 1048575 B is 1023.999... KB, which toFixed(2) renders as the bogus
    // "1024.00 KB". Promote values that would round up to the next unit.
    if (i > 0 && i < units.length - 1 && v >= 1023.995) {
      i += 1;
      v = bytes / Math.pow(1024, i);
    }
    return i === 0 ? Math.round(bytes) + " B" : v.toFixed(2) + " " + units[i];
  }

  /**
   * Format a bytes-per-second rate as a human-readable speed string.
   * @param {number} bps - The bytes-per-second rate
   * @returns {string} Formatted speed string (e.g. "1.50 MB/s")
   */
  function fmtSpeed(bps) {
    if (!Number.isFinite(bps) || bps <= 0) return "0 B/s";
    const units = ["B/s", "KB/s", "MB/s", "GB/s", "TB/s"];
    let i = Math.min(
      Math.floor(Math.log(bps) / Math.log(1024)),
      units.length - 1,
    );
    let v = bps / Math.pow(1024, i);
    // Same round-up promotion as fmtSize (speeds use 1 decimal above 10).
    if (i > 0 && i < units.length - 1 && v >= 1023.95) {
      i += 1;
      v = bps / Math.pow(1024, i);
    }
    // Byte rates below 1 KiB/s are integers ("512 B/s", not "512.00 B/s").
    if (i === 0) return Math.round(bps) + " B/s";
    return v.toFixed(v < 10 ? 2 : 1) + " " + units[i];
  }

  // Shared debounce for search/filter inputs — avoids re-running the whole
  // render on every keystroke.
  /**
   * Create a debounced version of a function.
   * @param {function} fn - The function to debounce
   * @param {number} ms - The debounce delay in milliseconds
   * @returns {function} The debounced function
   */
  function debounce(fn, ms) {
    let timer = null;
    let lastArgs = null;
    let lastThis = null;
    function invoke() {
      timer = null;
      const args = lastArgs;
      const self = lastThis;
      lastArgs = null;
      lastThis = null;
      fn.apply(self, args);
    }
    function debounced() {
      // Capture `this` at call time: the old version read it inside the
      // timer callback, where it is the timer/window, not the caller.
      lastArgs = arguments;
      lastThis = this;
      clearTimeout(timer);
      timer = setTimeout(invoke, ms || 150);
    }
    // Drop a pending invocation (e.g. a search box cleared mid-debounce).
    debounced.cancel = function () {
      clearTimeout(timer);
      timer = null;
      lastArgs = null;
      lastThis = null;
    };
    // Run a pending invocation now instead of waiting out the delay.
    debounced.flush = function () {
      if (timer !== null) {
        clearTimeout(timer);
        invoke();
      }
    };
    return debounced;
  }

  // Canvas shadows render differently in the two webview engines: WebKit
  // (macOS WKWebView) draws them noticeably larger and heavier than Chromium
  // (Windows WebView2) for the same `shadowBlur` value, which makes the
  // diagrams look dark and shadowy on macOS. Route every canvas shadow through
  // this helper so both platforms match. Tune WEBKIT_SHADOW_SCALE if needed.
  const WEBKIT_SHADOW_SCALE = 0.3;
  /**
   * Normalise a canvas shadow blur for the current rendering engine.
   * @param {number} px - Desired blur radius
   * @returns {number} Blur value to assign to `ctx.shadowBlur`
   */
  function canvasShadowBlur(px) {
    if (!px) return 0;
    const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
    const isWebKit = /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg\//.test(ua);
    return isWebKit ? px * WEBKIT_SHADOW_SCALE : px;
  }

  // Shared HTML-escaping (was duplicated in several modules).
  /**
   * Escape HTML special characters in a string.
   * @param {string} s - The input string
   * @returns {string} The escaped string
   */
  function escHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  // Safe-DOM helpers (window.DR): prefer textContent / createElement over
  // innerHTML so file names and paths can never inject markup. `el` builds
  // a node from a tag, an attrs object (class, style, title, data-* via
  // setAttribute for any other key) and child nodes/strings.
  function clearEl(node) {
    if (node) node.replaceChildren();
  }
  function setText(node, value) {
    if (node) node.textContent = value == null ? "" : String(value);
  }
  function makeEl(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const key of Object.keys(attrs)) {
        const value = attrs[key];
        if (value == null) continue;
        if (key === "class") node.className = String(value);
        else if (key === "text") node.textContent = String(value);
        else if (key === "style") node.style.cssText = String(value);
        else node.setAttribute(key, String(value));
      }
    }
    if (children) {
      for (const child of Array.isArray(children) ? children : [children]) {
        if (child == null) continue;
        node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
      }
    }
    return node;
  }
  window.DR = { esc: escHtml, clear: clearEl, text: setText, el: makeEl };

  window.fmtSize = fmtSize;
  window.fmtSpeed = fmtSpeed;
  window.debounce = debounce;
  window.escHtml = escHtml;
  window.canvasShadowBlur = canvasShadowBlur;
})();
