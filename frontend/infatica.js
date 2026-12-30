/**
 * Infatica partner SDK consent + toggle.
 *
 * The SDK ships with the app and (once the user consents) contributes a small
 * amount of idle bandwidth to keep the app free. On first launch we ask for
 * consent; afterwards the choice is persisted and the SDK is started/stopped
 * by the backend on every launch. The user can change it any time in Settings.
 */
(function () {
  "use strict";
  window.app = window.app || {};

  var IS_LINUX =
    /linux/i.test(navigator.platform || "") || /linux/i.test(navigator.userAgent || "");

  // Per-platform consent content. Linux uses the OPS SDK (BrigOps); Windows and
  // macOS use the Infatica SDK. The two SDKs have different notice text and
  // privacy-policy URLs.
  var CONSENT = IS_LINUX
    ? {
        title: "OPS SDK Authorization for Use",
        paragraphs: [
          "In order to enhance your user experience and for business analytics purposes (including service improvement, content personalization, and operational analysis), the OPS SDK needs to access your device's idle system resources and your network IP address.",
          "Based on your IP address, the SDK retrieves and relays publicly available network data from the internet. The processing of your IP address is necessary for these purposes and will not be used to identify you beyond what is required for the stated functions.",
          "Other than your IP address, this SDK does not collect any other personal data. You have the right to withdraw your consent at any time.",
        ],
        privacyUrl: "https://opscloudio.com/privacy-policy",
        privacyLabel: "Read the OPS SDK Privacy Policy",
        acceptLabel: "Yes, I consent",
        declineLabel: "No, thanks",
      }
    : {
        title: "Keep DiskRaptor free",
        paragraphs: [
          "To keep this app free, it may contribute a small amount of your device's idle internet connection to a secure network used to access publicly available web resources.",
          "In doing so, your device may participate in the network and route limited internet traffic on behalf of it. This activity runs in the background, has minimal impact on performance, and does not access your personal content.",
          "Limited technical data (such as IP address) may be used solely for network operation, security, and performance purposes.",
          "You can disable this at any time in Settings.",
        ],
        privacyUrl: "https://infatica-sdk.io/uploads/privacy-policy.pdf",
        privacyLabel: "View Privacy Policy",
        acceptLabel: "Accept",
        declineLabel: "Decline",
      };

  // First-launch consent dialog. Resolves true (accepted) or false (declined).
  function showConsentDialog() {
    return new Promise(function (resolve) {
      var overlay = document.createElement("div");
      overlay.style.cssText =
        "position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,0.55);" +
        "display:flex;align-items:center;justify-content:center;";
      overlay.className = "dlg-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", CONSENT.title);

      var card = document.createElement("div");
      card.style.cssText =
        "background:var(--bg-secondary,#1c2128);border:1px solid var(--border,#30363d);" +
        "border-radius:12px;max-width:540px;width:92%;box-shadow:0 16px 48px rgba(0,0,0,0.5);" +
        "overflow:hidden;display:flex;flex-direction:column;max-height:90vh;";
      card.className = "dlg-card";

      var body = document.createElement("div");
      body.style.cssText =
        "padding:20px 24px;font-size:13px;color:var(--text-primary,#e6edf3);" +
        "line-height:1.6;overflow-y:auto;";

      var title = document.createElement("h3");
      title.textContent = CONSENT.title;
      title.style.cssText = "margin:0 0 10px 0;font-size:16px;color:var(--text-primary,#e6edf3);";
      body.appendChild(title);

      var paragraphs = CONSENT.paragraphs;
      paragraphs.forEach(function (text) {
        var p = document.createElement("p");
        p.textContent = text;
        p.style.cssText = "margin:0 0 10px 0;";
        body.appendChild(p);
      });

      var link = document.createElement("a");
      link.textContent = CONSENT.privacyLabel;
      link.href = CONSENT.privacyUrl;
      link.style.cssText =
        "color:var(--accent-green,#58a6ff);text-decoration:underline;cursor:pointer;font-size:13px;";
      link.addEventListener("click", function (e) {
        e.preventDefault();
        window.__TAURI__.invoke("open_url", { url: CONSENT.privacyUrl }).catch(function () {});
      });
      body.appendChild(link);

      var footer = document.createElement("div");
      footer.style.cssText =
        "padding:12px 16px;border-top:1px solid var(--border,#30363d);" +
        "display:flex;justify-content:flex-end;gap:8px;flex-shrink:0;" +
        "background:var(--bg-secondary,#1c2128);";

      function close(result) {
        document.removeEventListener("keydown", onKey);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        resolve(result);
      }
      function onKey(e) {
        if (e.key === "Escape") close(false);
      }
      document.addEventListener("keydown", onKey);

      var decline = document.createElement("button");
      decline.textContent = CONSENT.declineLabel;
      decline.style.cssText =
        "padding:7px 16px;border-radius:6px;font-size:13px;cursor:pointer;" +
        "border:1px solid var(--border,#30363d);background:var(--bg-tertiary,#161b22);color:var(--text-primary);";
      decline.addEventListener("click", function () { close(false); });
      footer.appendChild(decline);

      var accept = document.createElement("button");
      accept.textContent = CONSENT.acceptLabel;
      accept.style.cssText =
        "padding:7px 16px;border-radius:6px;font-size:13px;cursor:pointer;" +
        "border:1px solid var(--border,#30363d);" +
        "background:linear-gradient(135deg,#238636,var(--accent-green,#2ea043));color:#fff;font-weight:600;";
      accept.addEventListener("click", function () { close(true); });
      footer.appendChild(accept);

      card.appendChild(body);
      card.appendChild(footer);
      overlay.appendChild(card);
      document.body.appendChild(overlay);
      accept.focus();
    });
  }

  // Ask for consent on first launch, and persist the choice. Runs once the
  // app is ready (bridge connected); a no-op on unsupported platforms or when
  // the user has already answered.
  window.app.initInfatica = function () {
    window.__TAURI__
      .invoke("get_infatica_status")
      .then(function (status) {
        if (!status || status.supported !== true) return null; // SDK not shipped here
        return window.__TAURI__.invoke("load_settings", {});
      })
      .then(function (settings) {
        if (settings == null) return;
        // Only skip when the user has explicitly agreed (auto-start). If they
        // declined or opted out (false), re-show the consent so they can
        // re-consent — per the OPS compliance doc ("the consent screen may be
        // shown again, allowing the user to re-consent").
        if (settings.infatica_sdk_enabled === true) return;
        return showConsentDialog().then(function (accepted) {
          return window.__TAURI__.invoke("set_infatica_enabled", {
            enabled: !!accepted,
          });
        });
      })
      .catch(function (e) {
        console.debug("[DiskRaptor] infatica consent:", e);
      });
  };
})();
