(function () {
  "use strict";
  window.app = window.app || {};
  /**
 * Clamp a scan-timeout value to the valid range [0, 3600].
 * @param {number} value - The requested timeout in seconds.
 * @returns {number} The clamped timeout value.
 */
window.app.scanTimeoutSeconds = function (value) {
    return Number.isInteger(value) && value >= 0 && value <= 3600 ? value : 120;
  };
  /**
 * Initialize the settings module: wire the settings dialog, load/save
 * settings, and set up keyboard shortcuts and RAM status bars.
 * @param {Object} config - Module configuration.
 * @param {HTMLInputElement} config.scanPath - The scan path input element.
 * @param {HTMLButtonElement} config.btnScan - The scan button element.
 * @param {HTMLButtonElement} config.btnBrowse - The browse button element.
 */
window.app.initSettings = function (config) {
    const { scanPath, btnScan, btnBrowse } = config;
    // ── First-run tips ────────────────────────────────
    (async function () {
      try {
        // Wait for translations to be ready (OS language resolved) so the tip
        // overlay never flashes in English.
        if (window.I18N && window.I18N.ready) await window.I18N.ready;
      // eslint-disable-next-line no-empty
      } catch (_) {}
      try {
        const s = await window.__TAURI__.invoke("load_settings", {});
        if (s && s.tips_dismissed) return;
      } catch (e) { console.debug("[DiskRaptor]", e); }
      const tipOv = document.getElementById("tip-overlay");
      const tipClose = document.getElementById("tip-close");
      const tipDont = document.getElementById("tip-dont-show");
      if (tipOv) tipOv.style.display = "flex";
      if (tipClose)
        tipClose.onclick = function () {
          tipOv.style.display = "none";
          if (tipDont && tipDont.checked) {
            window.__TAURI__
              .invoke("save_settings", { settings: { tips_dismissed: true } })
              .catch(function () {});
          }
        };
    })();
    // ── Settings dialog ─────────────────────────────────
    (function () {
      const so = document.getElementById("settings-overlay");
      if (!so) return;

      // Load settings ONCE at dialog open and cache locally — avoids 12+
      // redundant IPC round-trips to read the same settings object.
      let cachedSettings = null;
      function getSetting(key, fallback) {
        if (cachedSettings && key in cachedSettings) return cachedSettings[key];
        return fallback;
      }
      window.__TAURI__
        .invoke("load_settings", {})
        .then(function (s) { cachedSettings = s || {}; })
        .catch(function () { cachedSettings = {}; });

      // Populate language dropdown from I18N.LANGUAGES
      const langSel = document.getElementById("settings-language");
      if (langSel && window.I18N && Array.isArray(window.I18N.LANGUAGES)) {
        window.I18N.LANGUAGES.forEach(function (lang) {
          const opt = document.createElement("option");
          opt.value = lang.code;
          opt.textContent = (lang.flag ? lang.flag + " " : "") + (lang.label || lang.code);
          langSel.appendChild(opt);
        });
      }

      // Load saved default path into the text input.
      const defPathEl = document.getElementById("settings-default-path");
      if (defPathEl) {
        defPathEl.value = getSetting("default_scan_path", "");
      }

      // Load saved scan timeout into the number input.
      const timeoutEl = document.getElementById("settings-scan-timeout");
      if (timeoutEl) {
        const t = getSetting("scan_timeout_secs", 120);
        if (typeof t === "number") timeoutEl.value = t;
      }

      // Load saved language into the language dropdown.
      if (langSel) {
        const l = getSetting("language", "auto");
        if (l) langSel.value = l;
      }
      const isWin = /win/i.test(navigator.platform || "");
      const isMac = /mac/i.test(navigator.platform || "");
      const presets = isWin
        ? [
            { label: "Quick Scan", value: "C:\\Users" },
            { label: "Downloads", value: "C:\\Users\\Public\\Downloads" },
            { label: "Desktop", value: "C:\\Users\\Public\\Desktop" },
          ]
        : isMac
          ? [
              { label: "Quick Scan", value: "/Users" },
              { label: "Downloads", value: "~/Downloads" },
              { label: "Desktop", value: "~/Desktop" },
            ]
          : [
              { label: "Quick Scan", value: "/home" },
              { label: "Downloads", value: "~/Downloads" },
              { label: "Desktop", value: "~/Desktop" },
            ];
      const presetWrap = document.getElementById("settings-presets");
      if (presetWrap) {
        presetWrap.innerHTML = presets.map(function (p) {
          return '<button type="button" class="settings-preset" data-path="' + p.value + '" style="padding:6px 10px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;">' + p.label + '</button>';
        }).join("");
        presetWrap.querySelectorAll(".settings-preset").forEach(function (btn) {
          btn.addEventListener("click", function () {
            const input = document.getElementById("settings-default-path");
            if (input) input.value = this.dataset.path;
          });
        });
      }

      // Load current autostart state into the "Launch at login" checkbox.
      const autoStartEl = document.getElementById("settings-autostart");
      if (autoStartEl) {
        window.__TAURI__
          .invoke("get_autostart", {})
          .then(function (v) { autoStartEl.checked = v !== false; })
          .catch(function () {});
      }

      // Load terminal preference.
      const termEl = document.getElementById("settings-terminal");
      if (termEl) {
        termEl.value = getSetting("terminal_choice", "cmd");
      }

      // Accent color: load saved value, apply live on change.
      const accentEl = document.getElementById("settings-accent");
      if (accentEl) {
        const ac = getSetting("accent_color", "");
        if (ac) {
          accentEl.value = ac;
          document.documentElement.style.setProperty("--accent", ac);
        }
        accentEl.addEventListener("input", function () {
          document.documentElement.style.setProperty("--accent", accentEl.value);
        });
      }

      // Confirm-delete toggle.
      const confirmDelEl = document.getElementById("settings-confirm-delete");
      if (confirmDelEl) {
        const cd = getSetting("confirm_delete", true);
        if (typeof cd === "boolean") confirmDelEl.checked = cd;
      }

      // Disable system tray toggle.
      const disableTrayEl = document.getElementById("settings-disable-tray");
      if (disableTrayEl) {
        const dt = getSetting("disable_tray", false);
        if (typeof dt === "boolean") disableTrayEl.checked = dt;
      }

      // Follow symlinks toggle.
      const followSymlinksEl = document.getElementById("settings-follow-symlinks");
      if (followSymlinksEl) {
        const fs = getSetting("follow_symlinks", false);
        if (typeof fs === "boolean") {
          followSymlinksEl.checked = fs;
        } else {
          const tb = document.querySelector("#chk-follow-symlinks input");
          if (tb) followSymlinksEl.checked = tb.checked;
        }
      }

      // Infatica "keep free" toggle + privacy link. Load async so the toggle
      // reflects the persisted value (cachedSettings is populated async and
      // would otherwise always read the fallback on first paint).
      const infaticaEl = document.getElementById("settings-infatica");
      if (infaticaEl) {
        window.__TAURI__.invoke("load_settings", {}).then(function (s) {
          if (s && typeof s.infatica_sdk_enabled === "boolean") {
            infaticaEl.checked = s.infatica_sdk_enabled;
          }
        }).catch(function () {});
      }
      const infaticaPrivacy = document.getElementById("settings-infatica-privacy");
      if (infaticaPrivacy) {
        // Per-platform privacy policy: OPS SDK on Linux, Infatica elsewhere.
        const isLinux =
          /linux/i.test(navigator.platform || "") || /linux/i.test(navigator.userAgent || "");
        const privacyUrl = isLinux
          ? "https://opscloudio.com/privacy-policy"
          : "https://infatica-sdk.io/uploads/privacy-policy.pdf";
        infaticaPrivacy.addEventListener("click", function (e) {
          e.preventDefault();
          window.__TAURI__
            .invoke("open_url", { url: privacyUrl })
            .catch(function () {});
        });
      }

      // Diagram default: load saved mode into the dropdown.
      const diagramEl = document.getElementById("settings-diagram");
      if (diagramEl) {
        const m = getSetting("diagram_mode", "");
        if (m === "pie" || m === "treemap" || m === "bar") diagramEl.value = m;
      }

      // Theme dropdown: load saved theme async. `cachedSettings` is populated
      // asynchronously, so a synchronous read here would fall back to "auto"
      // and show the wrong value (and default to light on system-light setups).
      const themeSel = document.getElementById("settings-theme");
      if (themeSel) {
        window.__TAURI__.invoke("load_settings", {}).then(function (s) {
          const t = s && s.theme;
          themeSel.value = (t === "auto" || t === "light" || t === "dark") ? t : "dark";
        }).catch(function () {});
      }

        // Scheduled reports: load saved schedule into the controls.
        (function loadSchedule() {
          const en = document.getElementById("settings-sched-enabled");
          const fq = document.getElementById("settings-sched-freq");
          const sp = document.getElementById("settings-sched-path");
          const last = document.getElementById("settings-sched-last");
          if (!en || !fq || !sp) return;
          window.__TAURI__
            .invoke("load_settings", {})
            .then(function (s) {
              const sc = (s && s.report_schedule) || {};
              en.checked = sc.enabled === true;
              if (sc.frequency === "weekly" || sc.frequency === "daily") fq.value = sc.frequency;
              if (typeof sc.path === "string") sp.value = sc.path;
              if (last) {
                const t = window.__ || window.t || function (x) { return x; };
                last.textContent = sc.last_run
                  ? t("settings.sched_last").replace("{date}", new Date(sc.last_run).toLocaleString())
                  : t("settings.sched_never");
              }
            })
            .catch(function () {});
        })();

      document
        .getElementById("settings-close")
        ?.addEventListener("click", function () { so.style.display = "none"; });
      document
        .getElementById("settings-save")
        ?.addEventListener("click", async function () {
          const defPath = document.getElementById("settings-default-path")?.value || "";
          // Validate the default path: must be absolute and exist (same rules as start_scan).
          if (defPath && !/^[A-Za-z]:[\\/]|^[\\/]/.test(defPath)) {
            window.showToast("Default path must be an absolute path.", "error");
            return;
          }
          const timeoutEl = document.getElementById("settings-scan-timeout");
          if (timeoutEl && !timeoutEl.reportValidity()) return;
          const scanTimeout = window.app.scanTimeoutSeconds(timeoutEl ? timeoutEl.valueAsNumber : undefined);
          const selTheme = document.getElementById("settings-theme")?.value || "auto";
          const selLang = (document.getElementById("settings-language")?.value || "auto");
           const termChoice = termEl ? termEl.value : "cmd";
            const accentColor = accentEl ? accentEl.value : "";
            const autoStart = autoStartEl ? autoStartEl.checked : true;
             const confirmDelete = confirmDelEl ? confirmDelEl.checked : true;
             const disableTray = disableTrayEl ? disableTrayEl.checked : false;
             const followSymlinks = followSymlinksEl ? followSymlinksEl.checked : false;
             const diagramMode = diagramEl ? diagramEl.value : "";
             const schedEnEl = document.getElementById("settings-sched-enabled");
             const schedFqEl = document.getElementById("settings-sched-freq");
             const schedPathEl = document.getElementById("settings-sched-path");
             const reportSchedule = {
               enabled: !!(schedEnEl && schedEnEl.checked),
               frequency: (schedFqEl && (schedFqEl.value === "weekly" ? "weekly" : "daily")) || "daily",
               path: (schedPathEl && schedPathEl.value.trim()) || "",
             };
             // Shallow-merged on save: carry the runner's last_run stamp over.
             try {
               const cur = await window.__TAURI__.invoke("load_settings", {});
               const lr = cur && cur.report_schedule && cur.report_schedule.last_run;
               if (lr) reportSchedule.last_run = lr;
              } catch (_) { /* best-effort: last_run stamp is optional */ }
               const __t = window.__ || window.t || function (s) { return s; };
              if (autoStartEl) {
              window.__TAURI__
                .invoke("set_autostart", { enabled: autoStart })
                .catch(function (e) {
                  window.showToast(__t("toast.failed").replace("{err}", e && e.message ? e.message : e), "error");
                });
            }
            if (disableTrayEl) {
              window.__TAURI__
                .invoke("set_tray_enabled", { enabled: !disableTray })
                .catch(function (e) {
                  window.showToast(__t("toast.failed").replace("{err}", e && e.message ? e.message : e), "error");
                });
            }
            if (infaticaEl) {
              // Await the SDK consent write so it completes before save_settings
              // (both do a read-modify-write on settings.json; if they overlapped
              // the flag could be lost).
              await window.__TAURI__
                .invoke("set_infatica_enabled", { enabled: infaticaEl.checked })
                .catch(function (e) {
                  window.showToast(__t("toast.failed").replace("{err}", e && e.message ? e.message : e), "error");
                });
            }
            await window.__TAURI__
              .invoke("save_settings", { settings: { default_scan_path: defPath, scan_timeout_secs: scanTimeout, theme: selTheme, language: selLang, autostart: autoStart, terminal_choice: termChoice, accent_color: accentColor, confirm_delete: confirmDelete, disable_tray: disableTray, follow_symlinks: followSymlinks, diagram_mode: diagramMode, report_schedule: reportSchedule } })
              .catch(function (e) {
                window.showToast(__t("toast.failed").replace("{err}", e && e.message ? e.message : e), "error");
              });
          // Sync toolbar toggle so next scan uses the saved value.
          const tbFollow = document.querySelector("#chk-follow-symlinks input");
          if (tbFollow && followSymlinksEl) tbFollow.checked = followSymlinksEl.checked;
          // Apply diagram mode immediately.
          if (diagramEl && (diagramMode === "pie" || diagramMode === "treemap" || diagramMode === "bar")) {
            const target = document.querySelector('.diagram-mode[data-mode="' + diagramMode + '"]');
            if (target) target.click();
          }
          if (selTheme === "light") document.body.classList.add("light-theme");
          else if (selTheme === "dark") document.body.classList.remove("light-theme");
          else {
            const isLight = window.matchMedia("(prefers-color-scheme: light)").matches;
            document.body.classList.toggle("light-theme", isLight);
          }
          if (selLang !== "auto" && window.I18N && window.I18N.setLocale) {
            window.I18N.setLocale(selLang);
          }
          so.style.display = "none";
        });
      so.addEventListener("click", function (e) { if (e.target === so) so.style.display = "none"; });
    })();
    // ── Keyboard shortcuts ────────────────────────────
    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        if (btnScan && !btnScan.disabled) btnScan.click();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "o") {
        e.preventDefault();
        if (btnBrowse && !btnBrowse.disabled) btnBrowse.click();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "f") {
        const tf = document.getElementById("tree-filter");
        if (tf) { e.preventDefault(); tf.focus(); return; }
      }
      if (e.key === "Escape") {
        document.querySelectorAll("#about-overlay.active,#settings-overlay[style*='flex']").forEach(function (o) {
          o.classList.remove("active"); o.style.display = "none";
        });
      }
    });
    scanPath.addEventListener("keydown", function (e) {
      if (e.key === "Enter") btnScan.click();
    });
    // ── RAM status bars ────────────────────────────────────
     const ramAppFill = document.getElementById("ram-app-fill");
     const ramSysFill = document.getElementById("ram-sys-fill");
     const ramAppText = document.getElementById("ram-app-text");
     const ramSysText = document.getElementById("ram-sys-text");
     const ramBar = document.getElementById("ram-bar");
     const ramDetailPanel = document.getElementById("ram-detail-panel");
     const ramDetailApp = document.getElementById("ram-detail-app");
     const ramDetailSysUsed = document.getElementById("ram-detail-sys-used");
     const ramDetailSysFree = document.getElementById("ram-detail-sys-free");
     const ramDetailSysTotal = document.getElementById("ram-detail-sys-total");
     const ramDetailAppPct = document.getElementById("ram-detail-app-pct");
     const ramDetailSysPct = document.getElementById("ram-detail-sys-pct");
let detailVisible = false;
let ramIntervalId = null;
       if (ramBar) {
         ramBar.style.cursor = "pointer";
         ramBar.addEventListener("click", function () {
           try { if (typeof globalThis.gc === "function") globalThis.gc(); } catch (_) { /* GC hint only exists with --expose-gc */ }
           detailVisible = !detailVisible;
           if (ramDetailPanel) ramDetailPanel.style.display = detailVisible ? "flex" : "none";
           updateRam();
            if (detailVisible) window.showToast && window.showToast((window.__ || window.t || function (s) { return s; })("tools.memory_refreshed"), "info");
         });
       }
       const ramDetailClose = document.getElementById("btn-ram-detail-close");
       if (ramDetailClose) {
         ramDetailClose.addEventListener("click", function (e) {
           e.stopPropagation();
           detailVisible = false;
           if (ramDetailPanel) ramDetailPanel.style.display = "none";
         });
       }
     function formatBytes(v) {
       return window.fmtSize(v);
     }
     async function updateRam() {
       try {
         const [sysMem, procMem] = await Promise.all([
           window.__TAURI__.invoke("get_memory_info").catch(function(){return null}),
           window.__TAURI__.invoke("get_process_memory").catch(function(){return null})
         ]);
         if (sysMem && sysMem.total > 0) {
           const total = sysMem.total;
           const sysUsed = sysMem.used || (total - (sysMem.free || 0));
           const sysFree = sysMem.free || (total - sysUsed);
           const sysPct = Math.round((sysUsed / total) * 100);
           ramSysFill.style.width = sysPct + "%";
           ramSysFill.classList.add("ram-bar-fill-sys");
           ramSysFill.classList.toggle("critical", sysPct > 85);
           ramSysFill.classList.toggle("warning", sysPct > 70 && sysPct <= 85);
           ramSysText.textContent = formatBytes(sysUsed) + " / " + formatBytes(total) + " (" + sysPct + "%)";
           if (ramDetailSysUsed) ramDetailSysUsed.textContent = formatBytes(sysUsed);
           if (ramDetailSysFree) ramDetailSysFree.textContent = formatBytes(sysFree);
           if (ramDetailSysTotal) ramDetailSysTotal.textContent = formatBytes(total);
           if (ramDetailSysPct) ramDetailSysPct.textContent = sysPct + "%";
         }
         if (procMem && procMem.resident > 0) {
           const total = (sysMem && sysMem.total) || 1;
           const appMem = procMem.resident;
           const appPct = Math.round((appMem / total) * 100);
           ramAppFill.style.width = appPct + "%";
           ramAppText.textContent = formatBytes(appMem) + " (" + appPct + "%)";
           if (ramDetailApp) ramDetailApp.textContent = formatBytes(appMem);
           if (ramDetailAppPct) ramDetailAppPct.textContent = appPct + "%";
         }
} catch (e) { console.debug("[DiskRaptor]", e); }
      }
      updateRam();
      ramIntervalId = setInterval(updateRam, 3000);
      // Cleanup: stop RAM polling when the page unloads.
      window.addEventListener("beforeunload", function () {
        if (ramIntervalId) clearInterval(ramIntervalId);
      });
   };
})();
