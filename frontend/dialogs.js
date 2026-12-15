(function () {
  "use strict";

  // Custom modal dialogs that replace native prompt()/confirm()/alert().
  // Native dialogs are blocked/unstyled inside Tauri v2 webviews.

  // anchored: dock the card to the bottom-right corner instead of covering
  // the center of the scan window (used for the timeout/permission retry
  // prompt, where the user should keep seeing their scan results).
  // initialFocus: "cancel" focuses the safe button instead of the primary.
  function dialog({ message, placeholder, confirmText, cancelText, value, anchored, initialFocus }) {
    return new Promise(function (resolve) {
      const previouslyFocused = document.activeElement;
      const overlay = document.createElement("div");
      // Anchored variant: transparent, click-through backdrop — only the
      // card itself (bottom-right corner) captures the pointer, so the
      // scan window behind stays fully visible and usable.
      overlay.style.cssText =
        "position:fixed;inset:0;z-index:10000;" +
        (anchored
          ? "background:transparent;pointer-events:none;display:flex;align-items:flex-end;justify-content:flex-end;padding:16px;"
          : "background:rgba(0,0,0,0.55);display:flex;align-items:center;justify-content:center;");
      overlay.className = anchored ? "dlg-overlay dlg-anchored" : "dlg-overlay";
      overlay.setAttribute("role", "dialog");
      if (!anchored) overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute(
        "aria-label",
        String(message || "").split("\n")[0].slice(0, 120) || "Dialog",
      );

      const card = document.createElement("div");
      card.style.cssText =
        "background:var(--bg-secondary,#1c2128);border:1px solid var(--border,#30363d);" +
        "border-radius:12px;max-width:420px;width:90%;box-shadow:0 16px 48px rgba(0,0,0,0.5);" +
        "overflow:hidden;max-height:90vh;display:flex;flex-direction:column;" +
        (anchored ? "pointer-events:auto;" : "");
      card.className = "dlg-card";

      const body = document.createElement("div");
      body.style.cssText =
        "padding:18px 20px;font-size:13px;color:var(--text-primary,var(--text-primary));" +
        "line-height:1.5;white-space:pre-wrap;word-break:break-word;overflow-y:auto;";
      body.textContent = message;

      const input = placeholder !== undefined ? document.createElement("input") : null;
      if (input) {
        input.type = "text";
        input.value = value || "";
        input.style.cssText =
          "width:100%;margin-top:12px;padding:8px 10px;border-radius:6px;" +
          "border:1px solid var(--border,#30363d);background:var(--bg-tertiary,#161b22);" +
          "color:var(--text-primary,var(--text-primary));font-size:13px;";
        body.appendChild(input);
      }

      const footer = document.createElement("div");
      footer.style.cssText =
        "padding:10px 16px;border-top:1px solid var(--border,#30363d);" +
        "display:flex;flex-wrap:wrap;flex-shrink:0;justify-content:flex-end;gap:8px;background:var(--bg-secondary,#1c2128);";

      function makeBtn(text, isPrimary) {
        const b = document.createElement("button");
        b.textContent = text;
        b.style.cssText =
          "padding:7px 16px;border-radius:6px;font-size:13px;cursor:pointer;border:1px solid var(--border,#30363d);" +
          (isPrimary
            ? "background:linear-gradient(135deg,#238636,var(--accent-green));color:#fff;font-weight:600;"
            : "background:var(--bg-tertiary,#161b22);color:var(--text-primary);");
        return b;
      }

      let untrap = null;
      function close(result) {
        if (untrap) { untrap(); untrap = null; }
        document.removeEventListener("keydown", onKey);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        // Return focus to whatever had it before the popup, so dismissing
        // an error never strands keyboard focus on <body>.
        if (previouslyFocused && document.contains(previouslyFocused)) {
          previouslyFocused.focus();
        }
        resolve(result);
      }

      function onKey(e) {
        if (e.key === "Escape") close(null);
        if (e.key === "Enter" && input) close(input.value);
      }
      document.addEventListener("keydown", onKey);

      let cancelBtn = null;
      if (cancelText) {
        const cancel = makeBtn(cancelText, false);
        cancelBtn = cancel;
        cancel.addEventListener("click", function () { close(null); });
        footer.appendChild(cancel);
      }
      const ok = makeBtn(confirmText, true);
      ok.addEventListener("click", function () {
        if (input) { close(input.value); } else { close(true); }
      });
      footer.appendChild(ok);

      overlay.appendChild(card);
      card.appendChild(body);
      card.appendChild(footer);
      document.body.appendChild(overlay);
      if (input) input.focus();
      else if (initialFocus === "cancel" && cancelBtn) cancelBtn.focus();
      else if (ok) ok.focus();
      untrap = trapFocus(card);
    });
  }

  /**
   * Trap Tab focus inside a modal container so keyboard users can't tab out
   * into the page behind the overlay.
   * @param {HTMLElement} container - the modal card/root element
   * @returns {function} Cleanup function that removes the keydown listener
   */
  function trapFocus(container) {
    if (!container) return function () {};
    const onKey = function (e) {
      if (e.key !== "Tab") return;
      const focusables = container.querySelectorAll(
        'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return function () { document.removeEventListener("keydown", onKey); };
  }

  /**
   * Confirmation dialog. Resolves true/false.
   * @param {string} message - The message to display
   * @returns {Promise<boolean>} Resolves true on confirm, null on cancel
   */
  function confirmDialog(message) {
    const t = window.t;
    return dialog({ message, confirmText: t("dialog.ok") || "OK", cancelText: t("dialog.cancel") || "Cancel" });
  }

  /**
   * Yes/No dialog. Resolves true for yes, false for no.
   * @param {string} message - The message to display
   * @param {string} [yesText] - Custom yes button text
   * @param {string} [noText] - Custom no button text
   * @returns {Promise<boolean>} Resolves true for yes, false for no
   */
  function yesNoDialog(message, yesText, noText, opts) {
    return dialog({
      message,
      confirmText: yesText || window.t("dialog.yes") || "Yes",
      cancelText: noText || window.t("dialog.no") || "No",
      anchored: !!(opts && opts.anchored),
      initialFocus: opts && opts.initialFocus,
    });
  }

  /**
   * Alert dialog. Resolves undefined when dismissed.
   * @param {string} message - The message to display
   * @returns {Promise<void>}
   */
  function alertDialog(message, opts) {
    return dialog({
      message,
      confirmText: window.t("dialog.ok") || "OK",
      anchored: !!(opts && opts.anchored),
      initialFocus: opts && opts.initialFocus,
    });
  }

  /**
   * Prompt dialog. Resolves the entered string, or null on cancel.
   * @param {string} message - The message to display
   * @param {string} [defaultValue] - The default input value
   * @returns {Promise<string|null>} Resolves with the input value, or null on cancel
   */
  function promptDialog(message, defaultValue) {
    const t = window.t;
    return dialog({ message, placeholder: "", value: defaultValue, confirmText: t("dialog.ok") || "OK", cancelText: t("dialog.cancel") || "Cancel" });
  }

  window.confirmDialog = confirmDialog;
  window.yesNoDialog = yesNoDialog;
  window.alertDialog = alertDialog;
  window.promptDialog = promptDialog;
  window.trapFocus = trapFocus;
})();
