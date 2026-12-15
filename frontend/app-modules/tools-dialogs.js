/**
 * Tool dialogs extracted from tools.js: S.M.A.R.T. tools, memory
 * optimizer, browser cleanup and the app manager. Exposed on
 * window.app so tools.js can call them after all deferred scripts load.
 */
(function () {
  "use strict";
  window.app = window.app || {};

  // ── S.M.A.R.T. Tools overlay ─────────────────────────────
  function fmtBytes(b) {
    return window.fmtSize(b);
  }
  function esc(s) {
    return window.escHtml(s);
  }
  function fmtHours(h) {
    if (!h) return "—";
    const y = Math.floor(h / 8760);
    const d = Math.floor((h % 8760) / 24);
    return y > 0 ? y + "y " + d + "d" : d > 0 ? d + "d " + (h % 24) + "h" : h + "h";
  }
  function mediaLabel(t) {
    if (t === 4) return "SSD";
    if (t === 3) return "HDD";
    return "Unknown";
  }

  /**
 * Open the Memory Optimizer overlay: a gradient RAM gauge, the heaviest
 * processes (with a per-process Kill) and a dependency-free "Optimize All"
 * that trims idle working sets on Windows and re-measures RAM honestly.
 */
function openMemoryOptimizer() {
    const t = window.__ || window.t || function (s) { return s; };
    const esc = window.escHtml || function (s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };
    const fmt = window.fmtSize || function (b) { return b + " B"; };
    const old = document.getElementById("mem-overlay");
    if (old) old.remove();

    const overlay = document.createElement("div");
    overlay.id = "mem-overlay";
    overlay.className = "dr-overlay dr-overlay-dim";
    const card = document.createElement("div");
    card.className = "dr-card dr-card-xl";
    card.style.maxWidth = "760px";
    card.innerHTML =
      '<div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
      '<span style="font-size:14px;font-weight:600;">\uD83E\uDDE0 ' + esc(t("mem.title")) + "</span>" +
      '<div style="display:flex;gap:6px;">' +
      '<button class="mem-refresh" aria-label="' + esc(t("mem.refresh")) + '" title="' + esc(t("mem.refresh")) + '" style="padding:3px 8px;font-size:14px;border:none;background:none;color:var(--text-muted);cursor:pointer;">\u27F3</button>' +
      '<button class="mem-close" aria-label="' + esc(t("welcome.close")) + '" style="padding:3px 8px;font-size:14px;border:none;background:none;color:var(--text-muted);cursor:pointer;">\u2715</button>' +
      "</div>" +
      "</div>" +
      '<div style="padding:12px 16px;border-bottom:1px solid var(--border);">' +
      '<div style="height:16px;border-radius:8px;overflow:hidden;background:var(--bg-tertiary);">' +
      '<div class="mem-bar-fill" style="height:100%;width:0%;background:linear-gradient(90deg,var(--accent-blue,#1f6feb),var(--accent-green,#3fb950));transition:width .45s ease;"></div>' +
      "</div>" +
      '<div style="display:flex;gap:28px;margin-top:10px;flex-wrap:wrap;">' +
      '<div><div style="font-size:11px;color:var(--text-muted);">' + esc(t("mem.used")) + '</div><div class="mem-used" style="font-size:16px;font-weight:700;">\u2014</div></div>' +
      '<div><div style="font-size:11px;color:var(--text-muted);">' + esc(t("mem.available")) + '</div><div class="mem-avail" style="font-size:16px;font-weight:700;">\u2014</div></div>' +
      '<div><div style="font-size:11px;color:var(--text-muted);">' + esc(t("mem.total")) + '</div><div class="mem-total" style="font-size:16px;font-weight:700;">\u2014</div></div>' +
      "</div>" +
      "</div>" +
      '<div style="padding:8px 12px;border-bottom:1px solid var(--border);display:flex;gap:8px;align-items:center;">' +
      '<button class="mem-optimize" style="padding:7px 16px;font-size:12px;border:none;border-radius:6px;background:linear-gradient(135deg,var(--accent-blue,#1f6feb),var(--accent-green,#3fb950));color:#fff;cursor:pointer;font-weight:600;">\u26A1 ' + esc(t("mem.optimize_all")) + "</button>" +
      '<span class="mem-status" style="flex:1;font-size:12px;color:var(--text-muted);text-align:right;"></span>' +
      "</div>" +
      '<div class="mem-list" style="flex:1;overflow-y:auto;padding:6px 8px;min-height:280px;"></div>';
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    if (window.app && window.app.trapFocus) window.app.trapFocus(overlay);

    const closeBtn = card.querySelector(".mem-close");
    const refreshBtn = card.querySelector(".mem-refresh");
    const optBtn = card.querySelector(".mem-optimize");
    const statusEl = card.querySelector(".mem-status");
    const listEl = card.querySelector(".mem-list");
    const barEl = card.querySelector(".mem-bar-fill");
    const usedEl = card.querySelector(".mem-used");
    const availEl = card.querySelector(".mem-avail");
    const totalEl = card.querySelector(".mem-total");

    function onKey(e) {
      if (e.key === "Escape") close();
    }
    function close() {
      overlay.remove();
      document.removeEventListener("keydown", onKey);
    }
    closeBtn.addEventListener("click", close);
    overlay.addEventListener("click", function (e) { if (e.target === overlay) close(); });
    document.addEventListener("keydown", onKey);
    closeBtn.focus();

    function setMem(total, used, available) {
      totalEl.textContent = fmt(total);
      usedEl.textContent = fmt(used);
      availEl.textContent = fmt(available);
      const pct = total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : 0;
      barEl.style.width = pct.toFixed(1) + "%";
    }

    function renderRows(rows) {
      listEl.replaceChildren();
      if (!rows || !rows.length) {
        listEl.innerHTML = '<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:13px;">' + esc(t("mem.no_processes")) + "</div>";
        return;
      }
      rows.forEach(function (p) {
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:8px;padding:6px;border-bottom:1px solid var(--border);";
        const name = document.createElement("span");
        name.style.cssText = "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;";
        name.textContent = p.name || ("PID " + p.pid);
        name.title = p.name || "";
        const pid = document.createElement("span");
        pid.style.cssText = "width:60px;text-align:right;color:var(--text-muted);font-size:12px;";
        pid.textContent = p.pid;
        const cpu = document.createElement("span");
        cpu.style.cssText = "width:58px;text-align:right;color:var(--text-muted);font-size:12px;";
        cpu.textContent = (typeof p.cpu === "number" ? p.cpu.toFixed(0) : "0") + "%";
        const size = document.createElement("span");
        size.style.cssText = "width:90px;text-align:right;font-size:12px;font-variant-numeric:tabular-nums;";
        size.textContent = fmt(p.memory || 0);
        row.appendChild(name);
        row.appendChild(pid);
        row.appendChild(cpu);
        row.appendChild(size);
        if (p.protected || p.self) {
          const badge = document.createElement("span");
          badge.style.cssText = "width:44px;text-align:center;";
          badge.textContent = p.self ? "\uD83D\uDC51" : "\uD83D\uDD12";
          badge.title = p.self ? t("mem.this_app") : t("mem.protected");
          row.appendChild(badge);
        } else {
          const kill = document.createElement("button");
          kill.textContent = t("mem.kill");
          kill.style.cssText = "padding:4px 10px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:transparent;color:var(--accent-red,#da3633);cursor:pointer;";
          kill.addEventListener("click", function () { killOne(p); });
          row.appendChild(kill);
        }
        listEl.appendChild(row);
      });
    }

    async function killOne(p) {
      const ok = await window.confirmDialog(
        t("mem.kill_confirm").replace("{name}", p.name || ("PID " + p.pid)).replace("{pid}", p.pid),
      );
      if (!ok) return;
      try {
        const res = await window.__TAURI__.invoke("kill_process", { pid: p.pid });
        const data = res && res.data ? res.data : res;
        statusEl.textContent = t("mem.killed").replace("{name}", (data && data.name) || p.name);
        window.showToast && window.showToast(statusEl.textContent, "success");
        refresh();
      } catch (e) {
        const msg = t("mem.kill_failed")
          .replace("{name}", p.name || ("PID " + p.pid))
          .replace("{error}", (e && e.message) || String(e));
        statusEl.textContent = msg;
        window.showToast && window.showToast(msg, "error");
      }
    }

    async function refresh() {
      statusEl.textContent = t("mem.loading");
      try {
        const results = await Promise.all([
          window.__TAURI__.invoke("get_memory_info").catch(function () { return null; }),
          window.__TAURI__.invoke("list_processes").catch(function () { return null; }),
        ]);
        const m = results[0] && results[0].data ? results[0].data : results[0];
        if (m && m.total > 0) {
          const available = m.available || m.free || 0;
          const used = m.used || (m.total - available);
          setMem(m.total, used, available);
        } else {
          setMem(0, 0, 0);
        }
        const raw = results[1];
        const arr = raw && raw.data ? raw.data : (Array.isArray(raw) ? raw : []);
        renderRows(arr);
        statusEl.textContent = arr.length ? arr.length + " " + t("mem.processes") : t("mem.no_processes");
      } catch (e) {
        statusEl.textContent = e && e.message ? e.message : String(e);
      }
    }

    optBtn.addEventListener("click", async function () {
      optBtn.disabled = true;
      statusEl.textContent = t("mem.optimizing");
      if (typeof globalThis.gc === "function") { try { globalThis.gc(); } catch (_) { /* GC hint only exists with --expose-gc */ } }
      try {
        const res = await window.__TAURI__.invoke("optimize_memory");
        const data = res && res.data ? res.data : res;
        const freed = data && data.freed ? data.freed : 0;
        const trimmed = data && data.trimmed ? data.trimmed : 0;
        if (freed > 0) {
          statusEl.textContent = t("mem.freed").replace("{size}", fmt(freed));
          window.showToast && window.showToast(statusEl.textContent, "success");
        } else if (trimmed > 0) {
          statusEl.textContent = t("mem.trimmed").replace("{n}", trimmed);
        } else {
          statusEl.textContent = t("mem.nothing_freed");
        }
      } catch (e) {
        statusEl.textContent = e && e.message ? e.message : String(e);
      } finally {
        optBtn.disabled = false;
        refresh();
      }
    });

    refreshBtn.addEventListener("click", refresh);
    refresh();
  }

  /**
 * Open the S.M.A.R.T. tools overlay, optionally auto-scanning a drive.
 * @param {string} [autoScanId] - Drive ID to auto-scan after loading.
 */
function openSmartTools(autoScanId) {
    const t = window.__ || function (s) { return s; };
    const old = document.getElementById("smart-overlay");
    if (old) old.remove();

    const overlay = document.createElement("div");
    overlay.id = "smart-overlay";
    overlay.className = "smart-overlay";
    overlay.innerHTML =
      '<div class="smart-card">' +
      '<div class="smart-header">' +
      '<span class="smart-title">\uD83D\uDEE1\uFE0F ' + t("smart.title") + "</span>" +
      '<button class="smart-refresh-btn" id="smart-refresh" title="Refresh drive list" data-i18n-title="smart.refresh">\u27F3</button>' +
      '<button class="smart-close" id="smart-close" title="Close" aria-label="Close" data-i18n-title="welcome.close" data-i18n-aria-label="welcome.close">\u2715</button>' +
      "</div>" +
      '<div class="smart-body">' +
      '<div class="smart-drive-row">' +
      '<select class="smart-select" id="smart-drive"><option value="">' + t("smart.loading_drives") + "\u2026</option></select>" +
      '<button class="smart-scan-btn" id="smart-scan" disabled>' + t("smart.scan_health") + "</button>" +
      "</div>" +
      '<div class="smart-status" id="smart-status" aria-live="polite"></div>' +
      '<div class="smart-result" id="smart-result"></div>' +
      "</div>" +
      "</div>";
    document.body.appendChild(overlay);

    const closeBtn = overlay.querySelector("#smart-close");
    const refreshBtn = overlay.querySelector("#smart-refresh");
    const select = overlay.querySelector("#smart-drive");
    const scanBtn = overlay.querySelector("#smart-scan");
    const statusEl = overlay.querySelector("#smart-status");
    const resultEl = overlay.querySelector("#smart-result");

    function close() { overlay.remove(); }
    closeBtn.addEventListener("click", close);
    refreshBtn.addEventListener("click", loadDrives);
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) close();
    });
    function onKey(e) {
      if (e.key === "Escape") { close(); document.removeEventListener("keydown", onKey); }
      // Keep Tab inside the overlay (focus trap) so keyboard / screen-reader
      // users can't tab into the app behind the modal.
      if (e.key === "Tab") {
        const focusables = overlay.querySelectorAll(
          'button, [href], select, textarea, input, [tabindex]:not([tabindex="-1"])',
        );
        if (focusables.length === 0) { e.preventDefault(); return; }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === overlay)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKey);
    // Move focus into the overlay when it opens.
    if (closeBtn) closeBtn.focus();

    function loadDrives() {
      statusEl.className = "smart-status";
      statusEl.innerHTML = '<span class="smart-spinner"></span>' + t("smart.loading_drives");
      select.disabled = true;
      scanBtn.disabled = true;
      window.__TAURI__
      .invoke("list_disks")
      .then(function (res) {
        const disks = Array.isArray(res) ? res : (res && res.data ? res.data : []);
        if (!disks || disks.length === 0) {
          select.innerHTML = '<option value="">' + t("smart.no_drives") + "</option>";
          statusEl.textContent = t("smart.no_physical");
          return;
        }
        select.replaceChildren();
        disks.forEach(function (d) {
          const opt = document.createElement("option");
          opt.value = String(d.id);
          const sizeStr = fmtBytes(typeof d.size === "number" ? d.size : 0);
          opt.textContent =
            (d.name || d.model || "Disk " + d.id) +
            (sizeStr ? " \u2014 " + sizeStr : "");
          select.appendChild(opt);
        });
        select.value = String(disks[0].id);
        select.disabled = false;
        scanBtn.disabled = false;
        statusEl.textContent = t("smart.select_drive");
        if (autoScanId) {
          select.value = String(autoScanId);
          if (select.value) { scanBtn.click(); }
          autoScanId = null;
        }
      })
      .catch(function (e) {
        select.textContent = "";
        var errOpt = document.createElement("option");
        errOpt.value = "";
        errOpt.textContent = t("smart.error_list");
        select.appendChild(errOpt);
        const msg = e && e.message ? e.message : String(e);
        statusEl.textContent = t("smart.error_list") + msg;
        if (/sandbox|sandboxed/i.test(msg)) {
          statusEl.innerHTML =
            "S.M.A.R.T. is limited in the App Store build.<br>" +
            '<span style="font-size:12px;color:var(--text-secondary);">Download DiskRaptor from the website for the full S.M.A.R.T. report (smartmontools).</span>';
        } else if (/smartctl|smartmontools/i.test(msg)) {
          statusEl.innerHTML =
            "Could not list drives.<br>" +
            '<span style="font-size:12px;color:var(--text-secondary);">Install smartmontools to enable full S.M.A.R.T. reports:</span>' +
            '<div style="margin-top:8px;font-family:monospace;font-size:12px;background:rgba(0,0,0,0.4);padding:8px 10px;border-radius:6px;border:1px solid var(--border);">brew install smartmontools</div>' +
            '<div style="margin-top:8px;font-size:12px;color:var(--text-muted);">Then relaunch DiskRaptor and scan again.</div>';
        }
      });
    }
    loadDrives();

    scanBtn.addEventListener("click", function () {
      const id = select.value;
      if (!id) return;
      scanBtn.disabled = true;
      scanBtn.textContent = t("smart.scanning");
      statusEl.className = "smart-status";
      statusEl.innerHTML = '<span class="smart-spinner"></span>' + t("smart.querying");
      resultEl.replaceChildren();
      window.__TAURI__
        .invoke("get_smart_status", { deviceId: id })
        .then(function (r) {
          renderSmartResult(r);
        })
        .catch(function (e) {
          statusEl.className = "smart-status err";
          const msg = e && e.message ? e.message : String(e);
          if (/smartctl|smartmontools/i.test(msg)) {
            statusEl.innerHTML =
              "S.M.A.R.T. requires smartmontools, which is not installed.<br>" +
              '<span style="font-size:12px;color:var(--text-secondary);">Install it via Homebrew, then relaunch:</span>' +
              '<div style="margin-top:8px;font-family:monospace;font-size:12px;background:rgba(0,0,0,0.4);padding:8px 10px;border-radius:6px;border:1px solid var(--border);">brew install smartmontools</div>';
          } else {
            statusEl.textContent = (window.__ || function (s) { return s; })("status.error") + ": " + msg;
          }
        })
        .finally(function () {
          scanBtn.disabled = false;
          scanBtn.textContent = t("smart.scan_health");
        });
    });

    function renderSmartResult(r) {
      if (!r) {
        statusEl.className = "smart-status err";
        statusEl.textContent = (window.__ || function (s) { return s; })("status.no_data");
        return;
      }
      const attrs = Array.isArray(r.attributes) ? r.attributes : [];
      const unsupported = r.smart_supported === false || r.status === "Not Supported";
      const statusTxt = unsupported
        ? "S.M.A.R.T. Not Supported"
        : r.status || (Number(r.score) >= 85 ? "Healthy" : Number(r.score) >= 55 ? "Warning" : "Critical");
      const low = statusTxt.toLowerCase();
      const bannerCls = low === "warning" ? "warn" : low === "critical" || low === "unhealthy" ? "crit" : "";
      const tempStr = r.temperature_c != null ? Math.round(r.temperature_c) + "\u00B0C" : "\u2014";

      function findAttr(re) {
        for (let i = 0; i < attrs.length; i++) {
          if (re.test(attrs[i].name || "")) return attrs[i];
        }
        return null;
      }
      const wearAttr = findAttr(/wear/i);
      const powhAttr = findAttr(/power on hours|power_on_hours/i);
      const cyclesAttr = findAttr(/power cycles/i);
      const errAttr = findAttr(/uncorrected|media errors/i);

      const wear =
        r.wear != null ? r.wear : wearAttr ? parseFloat(wearAttr.raw) : null;
      const powh =
        r.power_on_hours != null
          ? r.power_on_hours
          : powhAttr ? parseInt(powhAttr.raw) || 0 : 0;
      const cycles = cyclesAttr ? cyclesAttr.raw : null;
      const uncorrected =
        (r.read_errors_uncorrected || 0) + (r.write_errors_uncorrected || 0) +
        (errAttr ? parseInt(errAttr.raw) || 0 : 0);

      const capacityStr = r.capacity ? fmtBytes(r.capacity) : "";

      function shorten(s, max) {
        s = String(s || "");
        return s.length > max ? s.substring(0, max) + "\u2026" : s;
      }
      function cell(label, value, title) {
        return (
          '<div class="smart-info-cell"><div class="c-label">' +
          esc(label) +
          '</div><div class="c-value" title="' +
          esc(title || value) +
          '">' +
          esc(value) +
          "</div></div>"
        );
      }
      function tile(icon, label, value) {
        return (
          '<div class="smart-tile"><div class="tile-label">' +
          icon +
          " " +
          esc(label) +
          '</div><div class="tile-value">' +
          esc(value) +
          "</div></div>"
        );
      }

      let tableRows = "";
      if (attrs.length === 0) {
        tableRows =
          '<tr><td colspan="7" style="padding:16px;text-align:center;color:var(--text-muted);">No S.M.A.R.T. attributes available.</td></tr>';
      } else {
        for (let ai = 0; ai < attrs.length; ai++) {
          const a = attrs[ai];
          const st = String(a.status || "OK").toLowerCase();
          const dotCls =
            st === "fail"
              ? "fail"
              : st === "warn" || st === "warning"
                ? "warn"
                : "ok";
          const stText =
            st === "fail" ? "FAIL" : st === "warn" || st === "warning" ? "WARN" : "OK";
          tableRows +=
            '<tr>' +
            '<td class="attr-id">' + esc(a.id != null ? a.id : "\u2014") + "</td>" +
            '<td class="attr-name">' + esc(a.name || "") + "</td>" +
            '<td class="attr-num">' + (a.current != null ? esc(a.current) : "\u2014") + "</td>" +
            '<td class="attr-num">' + (a.worst != null ? esc(a.worst) : "\u2014") + "</td>" +
            '<td class="attr-num">' + (a.threshold != null ? esc(a.threshold) : "\u2014") + "</td>" +
            '<td class="attr-raw">' + esc(a.raw || "\u2014") + "</td>" +
            '<td><span class="attr-status"><span class="attr-dot ' + dotCls + '"></span>' + stText + "</span></td>" +
            "</tr>";
        }
      }

      resultEl.innerHTML =
        '<div class="smart-banner ' + bannerCls + '">' +
        '<div class="banner-temp">' + tempStr + "</div>" +
        '<div class="banner-status">' + esc(statusTxt) + "</div>" +
        '<div class="banner-score">Health Score ' + (r.score != null ? esc(r.score) : "\u2014") + " / 100</div>" +
        '<div class="banner-scale"><div class="scale-track"><div class="scale-fill" style="width:' + Math.max(0, Math.min(100, Number(r.score) || 0)) + '%"></div></div></div>' +
        "</div>" +
        '<div style="text-align:right;padding:4px 0 8px;display:flex;justify-content:flex-end;gap:6px;">' +
        '<button class="smart-export-btn" id="smart-export" style="padding:4px 10px;font-size:11px;border:1px solid var(--border);border-radius:4px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;">\uD83D\uDCC4 Export .txt</button>' +
        '<button class="smart-export-btn" id="smart-export-json" style="padding:4px 10px;font-size:11px;border:1px solid var(--border);border-radius:4px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;">\u2699\uFE0F Export .json</button>' +
        "</div>" +
        '<div class="smart-info-grid">' +
        cell("Model", r.model || "\u2014") +
        cell("Firmware", r.firmware || "\u2014") +
        cell("Serial", shorten(r.serial, 22), r.serial) +
        cell("Interface", r.interface || "\u2014") +
        cell("Capacity", capacityStr || "\u2014") +
        cell("Media", mediaLabel(r.media_type)) +
        "</div>" +
        '<div class="smart-tiles-row">' +
        tile("\u26A1", "Wear", wear != null ? wear + "%" : "\u2014") +
        tile("\u23F1\uFE0F", "Power-On Hours", fmtHours(powh)) +
        tile("\uD83D\uDD01", "Power Cycles", cycles != null ? cycles : "\u2014") +
        tile("\u274C", "Uncorrected", uncorrected) +
        "</div>" +
        '<div class="smart-table-wrap"><table class="smart-attr-table">' +
        "<thead><tr><th>ID</th><th>Attribute</th><th>Current</th><th>Worst</th><th>Threshold</th><th>RAW</th><th>Status</th></tr></thead>" +
        "<tbody>" + tableRows + "</tbody>" +
        "</table></div>";

      const exportBtn = resultEl.querySelector("#smart-export");
      if (exportBtn) {
        exportBtn.onclick = function () {
          const lines = [];
          lines.push("DiskRaptor S.M.A.R.T. Report");
          lines.push("Generated: " + new Date().toISOString());
          lines.push("Model: " + (r.model || ""));
          lines.push("Firmware: " + (r.firmware || ""));
          lines.push("Serial: " + (r.serial || ""));
          lines.push("Interface: " + (r.interface || ""));
          lines.push("Capacity: " + capacityStr);
          lines.push("Media: " + mediaLabel(r.media_type));
          lines.push("Status: " + statusTxt);
          lines.push("Health Score: " + (r.score != null ? r.score : ""));
          lines.push("Temperature: " + tempStr);
          lines.push("Wear: " + (wear != null ? wear + "%" : ""));
          lines.push("Power-On Hours: " + fmtHours(powh));
          lines.push("Power Cycles: " + (cycles != null ? cycles : ""));
          lines.push("Uncorrected Errors: " + uncorrected);
          lines.push("");
          if (attrs.length === 0) {
            lines.push("No S.M.A.R.T. attributes available for this drive.");
          } else {
            lines.push("ID\tAttribute\tCurrent\tWorst\tThreshold\tRAW\tStatus");
            for (let ai = 0; ai < attrs.length; ai++) {
              const a = attrs[ai];
              lines.push(
                [a.id != null ? a.id : "", a.name || "", a.current != null ? a.current : "", a.worst != null ? a.worst : "", a.threshold != null ? a.threshold : "", a.raw || "", a.status || ""].join("\t")
              );
            }
          }
          const blob = new Blob([lines.join("\n")], { type: "text/plain" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "smart-report-" + (r.model || "disk").replace(/\W+/g, "_") + ".txt";
          a.click();
          URL.revokeObjectURL(url);
        };
      }
      const jsonBtn = resultEl.querySelector("#smart-export-json");
      if (jsonBtn) {
        jsonBtn.onclick = function () {
          const payload = {
            generated: new Date().toISOString(),
            device_id: r.device_id || "",
            model: r.model || "",
            firmware: r.firmware || "",
            serial: r.serial || "",
            interface: r.interface || "",
            capacity: r.capacity || 0,
            media: mediaLabel(r.media_type),
            status: statusTxt,
            score: r.score != null ? r.score : null,
            temperature_c: r.temperature_c != null ? r.temperature_c : null,
            wear: wear != null ? wear : null,
            power_on_hours: powh,
            power_cycles: cycles != null ? cycles : null,
            uncorrected: uncorrected,
            attributes: attrs,
          };
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "smart-report-" + (r.model || "disk").replace(/\W+/g, "_") + ".json";
          a.click();
          URL.revokeObjectURL(url);
        };
      }

      statusEl.className = "smart-status";
      if (unsupported) {
        statusEl.innerHTML = t("smart.not_supported");
      } else {
        const missingAttrs =
          r.temperature_c == null && (r.wear == null || r.percentage_used == null);
        if (r.source === "wmi" && missingAttrs) {
          statusEl.innerHTML =
            t("smart.basic_health") + " " +
            '<button class="smart-admin-btn" id="smart-admin-btn">' + t("smart.run_admin") + "</button>";
          const ab = document.getElementById("smart-admin-btn");
          if (ab) {
            ab.onclick = function () {
              ab.disabled = true;
              ab.textContent = t("smart.restarting");
              window.__TAURI__
                .invoke("restart_as_admin", { deviceId: String(select.value || "") })
                .catch(function () {
                  ab.disabled = false;
                  ab.textContent = t("smart.run_admin");
                });
            };
          }
        } else if (r.source === "wmi") {
          statusEl.textContent =
            "Health status retrieved from WMI. Install smartmontools for the full CrystalDiskInfo-style table.";
        } else {
          statusEl.textContent = t("smart.scan_complete");
        }
      }
    }
  }

  // Expose so an elevated relaunch (`--smart-scan <device>`) can re-open the
  // S.M.A.R.T. tool and auto-scan the same drive.
  window.app.openSmartTools = openSmartTools;
  window.__smartAutoScan = function (id) {
    if (window.app && window.app.openSmartTools) {
      window.app.openSmartTools(String(id));
    }
  };

  // ── Clean Browser Tools overlay ─────────────────────────────
  function fmtSize(b) {
    return window.fmtSize(b);
  }

  function openBrowserTools() {
    const old = document.getElementById("browser-overlay");
    if (old) old.remove();

    const overlay = document.createElement("div");
    overlay.id = "browser-overlay";
    overlay.className = "smart-overlay";
    overlay.innerHTML =
      '<div class="smart-card browser-card">' +
      '<div class="smart-header">' +
      '<span class="smart-title">\uD83E\uDDF9 <span data-i18n="menu.browser_tools">Clean Browser Tools</span></span>' +
      '<button class="smart-close" id="browser-close" title="Close" aria-label="Close" data-i18n-title="welcome.close" data-i18n-aria-label="welcome.close">\u2715</button>' +
      "</div>" +
      '<div class="smart-body">' +
      '<div class="browser-toolbar">' +
      '<button class="browser-btn ghost" id="browser-refresh">\u27F3 <span data-i18n="action.refresh">Refresh</span></button>' +
      '<button class="browser-btn ghost" id="browser-select-all"><span data-i18n="trash.select_all">Select All</span></button>' +
      '<button class="browser-btn ghost" id="browser-select-none"><span data-i18n="dup.select_none">Select None</span></button>' +
      '<button class="browser-btn ghost" id="browser-select-cookies"><span data-i18n="browser.select_cookies">Select All Cookies</span></button>' +
      '<button class="browser-btn ghost" id="browser-select-caches"><span data-i18n="browser.select_caches">Select All Caches</span></button>' +
      '<button class="browser-btn danger" id="browser-clean">\uD83D\uDDD1\uFE0F Clean Selected</button>' +
      "</div>" +
      '<div class="smart-status" id="browser-status"></div>' +
      '<div class="browser-list" id="browser-list"></div>' +
      "</div>" +
      "</div>";
    document.body.appendChild(overlay);

    const closeBtn = overlay.querySelector("#browser-close");
    const refreshBtn = overlay.querySelector("#browser-refresh");
    const selectAllBtn = overlay.querySelector("#browser-select-all");
    const selectNoneBtn = overlay.querySelector("#browser-select-none");
    const cleanBtn = overlay.querySelector("#browser-clean");
    const statusEl = overlay.querySelector("#browser-status");
    const listEl = overlay.querySelector("#browser-list");

    function close() { overlay.remove(); }
    closeBtn.addEventListener("click", close);
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) close();
    });
    function onKey(e) {
      if (e.key === "Escape") { close(); document.removeEventListener("keydown", onKey); }
    }
    document.addEventListener("keydown", onKey);

    let browsers = [];
    const browserIconCache = {};

    const BROWSER_EMOJI = {
      "Google Chrome": "\uD83C\uDF10",
      "Microsoft Edge": "\uD83C\uDF00",
      Safari: "\uD83E\uDD85",
      Firefox: "\uD83E\uDD8A",
      Opera: "\u2B55",
      "Opera GX": "\uD83C\uDFAE",
      Brave: "\uD83E\uDD81",
      Chromium: "\u2699\uFE0F",
      Vivaldi: "\uD83C\uDFBB",
      "Yandex Browser": "\uD83E\uDDF2",
      "Tor Browser": "\uD83E\uDDC5",
      "Internet Explorer": "\uD83C\uDD38\uFE0F",
      Waterfox: "\uD83E\uDD8A",
      "Pale Moon": "\uD83C\uDF19",
      Maxthon: "\uD83E\uDDED",
      Arc: "\uD83D\uDD36",
      "Avast Secure Browser": "\uD83D\uDEE1\uFE0F",
      "AVG Secure Browser": "\uD83D\uDEE1\uFE0F",
      CocCoc: "\uD83C\uDF0F",
      "Epic Privacy Browser": "\uD83D\uDD12",
      Slimjet: "\uD83D\uDE80",
    };

    function loadBrowserIcons() {
      listEl.querySelectorAll(".browser-icon").forEach(function (img) {
        const exe = img.dataset.exe;
        if (!exe) return;
        const wrap = img.parentElement;
        const emoji = wrap ? wrap.querySelector(".browser-emoji") : null;
        function apply(src) {
          if (!src) return;
          if (emoji) emoji.style.display = "none";
          img.src = src;
          img.style.display = "block";
        }
        if (browserIconCache[exe]) {
          apply(browserIconCache[exe]);
          return;
        }
        window.__TAURI__
          .invoke("get_browser_icon", { exe: exe })
          .then(function (res) {
            const src =
              typeof res === "string" && res.indexOf("data:") === 0
                ? res
                : null;
            if (src) {
              browserIconCache[exe] = src;
              apply(src);
            }
          })
          .catch(function () {});
      });
    }

    function renderList() {
      if (browsers.length === 0) {
        listEl.innerHTML =
          '<div style="padding:22px;text-align:center;color:var(--text-muted);font-size:13px;">No installed browsers with cookies/cache found.</div>';
        return;
      }
      let html =
        '<div class="browser-row browser-row-head">' +
        '<span class="browser-name">\u2714 Browser</span>' +
        '<span class="browser-size">\uD83C\uDF6A Cookies</span>' +
        '<span class="browser-size">\uD83D\uDCBE Cache</span>' +
        '<span class="browser-total">Total</span>' +
        "</div>";
for (let i = 0; i < browsers.length; i++) {
         const b = browsers[i];
         const emoji = BROWSER_EMOJI[b.name] || "\uD83C\uDF10";
         const cookiePaths = Array.isArray(b.cookie_paths) ? b.cookie_paths : [];
         const cachePaths = Array.isArray(b.cache_paths) ? b.cache_paths : [];
         const pathTitle = (cookiePaths.concat(cachePaths)).map(function (p) { return p; }).join("\n") || "";
         const profiles = Array.isArray(b.profiles) ? b.profiles : [];
         const profileHtml = profiles.length > 1
           ? '<select class="browser-profile" data-name="' + esc(b.name) + '">'
             + '<option value="">' + (window.__ || function (s) { return s; })("browser.all_profiles") + '</option>'
             + profiles.map(function (p) { return '<option value="' + esc(p) + '">' + esc(p) + '</option>'; }).join("")
             + '</select>'
           : '';
         html +=
           '<div class="browser-row" data-name="' + esc(b.name) + '" title="' + esc(pathTitle) + '">' +
           '<span class="browser-name">' +
           '<input type="checkbox" class="browser-row-check" title="Select all for ' + esc(b.name) + '" />' +
           '<span class="browser-icon-wrap">' +
           '<span class="browser-emoji">' + emoji + "</span>" +
           '<img class="browser-icon" data-exe="' + esc(b.exe || "") + '" alt="" style="display:none;" />' +
           "</span>" +
           '<span class="browser-name-text">' + esc(b.name) + "</span>" +
           "</span>" +
           '<label class="browser-part" title="Clean cookies for ' + esc(b.name) + '">' +
           '<input type="checkbox" class="browser-check" data-name="' + esc(b.name) + '" data-part="cookies" />' +
           '<span class="browser-size cookie">' + fmtSize(b.cookie_size) + (cookiePaths.length > 0 ? '<span class="browser-fcount"> \u00B7 ' + cookiePaths.length + "</span>" : "") + "</span>" +
           "</label>" +
           '<label class="browser-part" title="Clean cache for ' + esc(b.name) + '">' +
           '<input type="checkbox" class="browser-check" data-name="' + esc(b.name) + '" data-part="cache" />' +
           '<span class="browser-size cache">' + fmtSize(b.cache_size) + (cachePaths.length > 0 ? '<span class="browser-fcount"> \u00B7 ' + cachePaths.length + "</span>" : "") + "</span>" +
           "</label>" +
           profileHtml +
           '<span class="browser-total">' + fmtSize(b.total_size || (b.cookie_size + b.cache_size)) + "</span>" +
           "</div>";
       }
      listEl.innerHTML = html;
      // Per-browser row select: checks both parts.
      listEl.querySelectorAll(".browser-row-check").forEach(function (rc) {
        rc.onchange = function () {
          const row = rc.closest(".browser-row");
          row.querySelectorAll(".browser-check").forEach(function (c) { c.checked = rc.checked; });
        };
      });
      loadBrowserIcons();
      cleanBtn.disabled = false;
    }

    function load() {
      statusEl.className = "smart-status";
      statusEl.innerHTML = '<span class="smart-spinner"></span>' + (window.__ || function (s) { return s; })("browser.scanning");
      cleanBtn.disabled = true;
      window.__TAURI__
        .invoke("list_browser_data")
        .then(function (res) {
          browsers = Array.isArray(res) ? res : (res && res.data ? res.data : []);
          renderList();
          statusEl.className = "smart-status";
          statusEl.textContent =
            browsers.length + " browser(s) detected. Select browsers to clean their cookies and cache.";
        })
        .catch(function (e) {
          statusEl.className = "smart-status err";
          statusEl.textContent = window.t("status.error_prefix") + (e && e.message ? e.message : e);
        });
    }

    refreshBtn.addEventListener("click", load);
    selectAllBtn.addEventListener("click", function () {
      listEl.querySelectorAll(".browser-check").forEach(function (c) { c.checked = true; });
    });
    selectNoneBtn.addEventListener("click", function () {
      listEl.querySelectorAll(".browser-check").forEach(function (c) { c.checked = false; });
    });
    document
      .getElementById("browser-select-cookies")
      .addEventListener("click", function () {
        listEl
          .querySelectorAll('.browser-check[data-part="cookies"]')
          .forEach(function (c) { c.checked = true; });
      });
    document
      .getElementById("browser-select-caches")
      .addEventListener("click", function () {
        listEl
          .querySelectorAll('.browser-check[data-part="cache"]')
          .forEach(function (c) { c.checked = true; });
      });

cleanBtn.addEventListener("click", async function () {
       const byName = {};
       listEl.querySelectorAll(".browser-check:checked").forEach(function (c) {
         const n = c.dataset.name;
         const part = c.dataset.part;
         if (!byName[n]) byName[n] = { cookies: false, cache: false };
         byName[n][part] = true;
       });
       const names = Object.keys(byName);
       if (names.length === 0) {
         statusEl.className = "smart-status";
         statusEl.textContent = (window.__ || function (s) { return s; })("browser.nothing_selected");
         return;
       }
       const selCount = names.reduce(function (s, n) {
         return s + (byName[n].cookies ? 1 : 0) + (byName[n].cache ? 1 : 0);
       }, 0);
       const ok = await window.confirmDialog(
         "Clean " + selCount + " selection(s) in " + names.length + " browser(s)?\n\nCleaning cookies will sign you out of websites in those browsers.",
       );
       if (!ok) return;
       cleanBtn.disabled = true;
       let freed = 0;
       let failed = 0;
       for (let i = 0; i < names.length; i++) {
         const n = names[i];
         statusEl.innerHTML =
           '<span class="smart-spinner"></span>Cleaning ' + (i + 1) + "/" + names.length + ": " + esc(n) + "\u2026";
         try {
           const profEl = listEl.querySelector('.browser-profile[data-name="' + esc(n) + '"]');
           const prof = profEl && profEl.value ? profEl.value : null;
           const r = await window.__TAURI__.invoke("clean_browser", {
             name: n,
             cookies: byName[n].cookies,
             cache: byName[n].cache,
             profile: prof,
           });
           freed += (r && r.freed) || 0;
         } catch (e) {
           failed++;
           console.warn("Clean failed:", n, e);
         }
       }
       statusEl.className = "smart-status";
       if (failed > 0) {
         statusEl.textContent =
           "Cleaned " + (names.length - failed) + " browser(s), " + failed + " failed. Freed " + fmtSize(freed) + ".";
       } else {
         statusEl.textContent =
           "Cleaned " + names.length + " browser(s). Freed " + fmtSize(freed) + ".";
       }
       load();
     });

    load();
  }

  // ── App Manager overlay ──────────────────────────────────────
  function openAppManager() {
    const t = window.__ || window.t || function (s) { return s; };
    const old = document.getElementById("app-manager-overlay");
    if (old) old.remove();

    const overlay = document.createElement("div");
    overlay.id = "app-manager-overlay";
    overlay.className = "dr-overlay dr-overlay-dim";
    const card = document.createElement("div");
    card.className = "dr-card dr-card-xl";
    // The app table needs more room than the default dialog width.
    card.style.maxWidth = "920px";
    card.innerHTML =
      '<div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
      '<span style="font-size:14px;font-weight:600;">📦 ' + t("tools.app_manager") + '</span>' +
      '<button class="am-close" aria-label="Close" style="padding:3px 8px;font-size:14px;border:none;background:none;color:var(--text-muted);cursor:pointer;">\u2715</button>' +
      "</div>" +
      '<div class="am-toolbar" style="padding:8px 12px;border-bottom:1px solid var(--border);display:flex;gap:6px;align-items:center;flex-wrap:wrap;">' +
      '<button class="am-refresh" style="padding:5px 12px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;">\u27F3 ' + t("appmgr.refresh") + '</button>' +
      '<button class="am-select-all" style="padding:5px 12px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;">' + t("appmgr.select_all") + '</button>' +
      '<button class="am-select-none" style="padding:5px 12px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;">' + t("appmgr.select_none") + '</button>' +
      '<button class="am-check-updates" style="padding:5px 12px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;">🔄 ' + t("appmgr.check_updates") + '</button>' +
      '<button class="am-update-btn" style="padding:5px 12px;font-size:12px;border:none;border-radius:6px;background:linear-gradient(135deg,var(--accent-blue,#1f6feb),var(--accent-green,#3fb950));color:#fff;cursor:pointer;font-weight:600;">⬆ ' + t("appmgr.update_all") + '</button>' +
      '<input class="am-filter" type="search" placeholder="' + t("appmgr.filter_placeholder") + '" aria-label="' + t("appmgr.filter_placeholder") + '" style="padding:5px 8px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-tertiary);color:var(--text-primary);width:200px;margin-left:4px;" />' +
      '<span class="am-status" style="flex:1;font-size:12px;color:var(--text-muted);text-align:right;"></span>' +
      "</div>" +
      '<div class="am-list" style="flex:1;overflow-y:auto;padding:0;min-height:300px;"></div>' +
      '<div style="padding:10px 16px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
      '<span class="am-total" style="font-size:12px;color:var(--text-muted);"></span>' +
      '<div style="display:flex;gap:8px;align-items:center;">' +
      '<button class="am-admin-btn" title="' + t("appmgr.admin_hint") + '" style="padding:7px 14px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;font-weight:600;">🛡️ ' + t("appmgr.uninstall_admin") + '</button>' +
      '<button class="am-uninstall-btn" style="padding:7px 16px;font-size:12px;border:none;border-radius:6px;background:linear-gradient(135deg,#da3633,var(--accent-red));color:#fff;cursor:pointer;font-weight:600;">🗑️ ' + t("appmgr.uninstall_selected") + '</button>' +
      "</div>" +
      "</div>";
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    if (window.app.trapFocus) window.app.trapFocus(overlay);

    const listEl = card.querySelector(".am-list");
    const statusEl = card.querySelector(".am-status");
    const totalEl = card.querySelector(".am-total");
    const uninstallBtn = card.querySelector(".am-uninstall-btn");
    const adminBtn = card.querySelector(".am-admin-btn");
    const updateBtn = card.querySelector(".am-update-btn");
    // Elevation on macOS/Linux is handled by the package manager (polkit/sudo),
    // so the Windows-only "uninstall as admin" button must not be offered.
    const platform = (navigator.platform || navigator.userAgent || "").toLowerCase();
    const isWindows = platform.indexOf("win") === 0 || platform.indexOf("windows") >= 0;
    if (!isWindows) adminBtn.style.display = "none";
    let apps = [];
    let sortKey = "name";
    let sortDir = 1;
    let filterText = "";

    const AM_GRID =
      "26px minmax(0,1.7fr) minmax(0,1.1fr) 82px 78px 88px 94px";

    // Clicking a new column starts with its natural direction; the active
    // column toggles. Size and date are most useful largest/newest first.
    function defaultSortDir(key) {
      return key === "size" || key === "date" ? -1 : 1;
    }

    function compareApps(a, b, key) {
      let cmp;
      if (key === "size") {
        cmp = (a.install_size || 0) - (b.install_size || 0);
      } else {
        const av = String(a[key] || "").toLowerCase();
        const bv = String(b[key] || "").toLowerCase();
        cmp = av < bv ? -1 : av > bv ? 1 : 0;
      }
      if (cmp === 0) {
        const an = String(a.name || "").toLowerCase();
        const bn = String(b.name || "").toLowerCase();
        cmp = an < bn ? -1 : an > bn ? 1 : 0;
      }
      return cmp;
    }

    function visibleApps() {
      const needle = filterText.trim().toLowerCase();
      const list = needle
        ? apps.filter(function (app) {
            return String(app.name || "").toLowerCase().indexOf(needle) >= 0;
          })
        : apps.slice();
      list.sort(function (a, b) {
        return compareApps(a, b, sortKey) * sortDir;
      });
      return list;
    }

    function close() { overlay.remove(); }
    card.querySelector(".am-close").onclick = close;
    overlay.onclick = function (e) { if (e.target === overlay) close(); };
    document.addEventListener("keydown", function onKey(e) {
      if (e.key === "Escape") { close(); document.removeEventListener("keydown", onKey); }
    });

    function selectedApps() {
      return apps.filter(function (app) { return app.checked; });
    }

    function fmtSize(bytes) {
      if (bytes === 0) return "0 B";
      const k = 1024;
      const sizes = ["B", "KB", "MB", "GB", "TB"];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
    }

    // Loose name normalisation so registry DisplayNames line up with winget's
    // package names ("(x64)", "(User)", "remove only" suffixes etc.).
    function normName(s) {
      return String(s || "")
        .toLowerCase()
        .replace(/\((x64|x86|64-bit|32-bit|user|current user|remove only)\)/g, " ")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
    }
    function findUpdate(updates, app) {
      const name = app && app.name;
      const n = normName(name);
      const packageId = normName(app && app.package_id);
      const packageSource = String((app && app.package_source) || "").toLowerCase();
      // Prefer an exact package-id match (winget id, bundle id, apt package,
      // flatpak/snap app id) so name collisions across managers cannot attach
      // the wrong update.
      if (packageId) {
        for (let i = 0; i < updates.length; i++) {
          if (normName(updates[i].id) !== packageId) continue;
          const source = String(updates[i].source || "").toLowerCase();
          if (packageSource && source && packageSource !== source) continue;
          return updates[i];
        }
      }
      if (!n) return null;
      for (let i = 0; i < updates.length; i++) {
        const un = normName(updates[i].name);
        if (!un) continue;
        if (un === n) return updates[i];
        if (un.length > 3 && (un.indexOf(n) >= 0 || n.indexOf(un) >= 0)) return updates[i];
      }
      return null;
    }

    function sortHeader(key, label, alignRight) {
      const active = key === sortKey;
      const arrow = active ? (sortDir === 1 ? "\u25B2" : "\u25BC") : "\u2195";
      const hint = active
        ? (sortDir === 1 ? t("appmgr.sort_ascending") : t("appmgr.sort_descending"))
        : t("appmgr.sort_direction");
      return (
        '<button type="button" class="am-sort-col" data-key="' + key + '"' +
        ' aria-label="' + esc(label + " - " + hint) + '"' +
        ' title="' + esc(hint) + '"' +
        ' style="display:flex;align-items:center;justify-content:' + (alignRight ? "flex-end" : "flex-start") + ';gap:3px;background:none;border:none;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:left;overflow:hidden;white-space:nowrap;">' +
        esc(label) +
        ' <span style="font-size:9px;opacity:' + (active ? "1" : "0.4") + ';">' + arrow + "</span>" +
        "</button>"
      );
    }

    function headerHtml() {
      return (
        '<div class="am-head" style="display:grid;grid-template-columns:' + AM_GRID +
        ';gap:8px;align-items:center;padding:6px 8px;position:sticky;top:0;z-index:2;background:var(--bg-secondary);border-bottom:1px solid var(--border);font-size:11px;color:var(--text-muted);">' +
        "<span></span>" +
        sortHeader("name", t("appmgr.sort_name")) +
        sortHeader("publisher", t("appmgr.sort_publisher")) +
        sortHeader("version", t("appmgr.sort_version")) +
        '<span style="white-space:nowrap;">' + t("appmgr.column_update") + "</span>" +
        sortHeader("size", t("appmgr.sort_size"), true) +
        sortHeader("date", t("appmgr.sort_date")) +
        "</div>"
      );
    }

    function render() {
      if (apps.length === 0) {
        listEl.innerHTML = '<div style="padding:30px;text-align:center;color:var(--text-muted);font-size:13px;">' + t("appmgr.no_apps") + "</div>";
        totalEl.textContent = "";
        uninstallBtn.disabled = true;
        adminBtn.disabled = true;
        return;
      }
      const list = visibleApps();
      let html = headerHtml();
      let totalSize = 0;
      if (list.length === 0) {
        html +=
          '<div style="grid-column:1/-1;padding:30px;text-align:center;color:var(--text-muted);font-size:13px;">' +
          t("appmgr.no_matches") +
          "</div>";
      }
      for (let i = 0; i < list.length; i++) {
        const app = list[i];
        const idx = apps.indexOf(app);
        totalSize += app.install_size || 0;
        const iconHtml = app.icon_path
          ? '<img class="am-icon" data-icon="' + esc(app.icon_path) + '" alt="" style="width:20px;height:20px;border-radius:4px;object-fit:contain;flex-shrink:0;display:none;" />' +
            '<span class="am-icon-fallback" style="font-size:18px;flex-shrink:0;">\uD83D\uDCE6</span>'
          : '<span class="am-icon-fallback" style="font-size:18px;flex-shrink:0;">\uD83D\uDCE6</span>';
        const updateHtml = app.update_available
          ? '<span title="' + esc(t("appmgr.update_available")) + '" style="font-size:11px;color:var(--accent-green,#3fb950);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">\u2B06 ' + esc(app.update_available) + "</span>"
          : "<span></span>";
        html +=
          '<div class="am-item" data-idx="' + idx + '" title="' + esc(app.install_location || "") + '" style="display:grid;grid-template-columns:' + AM_GRID + ';gap:8px;align-items:center;padding:4px 8px;cursor:pointer;font-size:12px;">' +
          '<input type="checkbox"' + (app.checked ? " checked" : "") + ' style="width:14px;height:14px;cursor:pointer;flex-shrink:0;" />' +
          '<span style="display:flex;align-items:center;gap:6px;overflow:hidden;min-width:0;">' +
          iconHtml +
          '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(app.name || "") + "</span></span>" +
          '<span style="color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(app.publisher || "") + "</span>" +
          '<span style="color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(app.version || "") + "</span>" +
          updateHtml +
          '<span style="font-family:monospace;font-size:11px;color:var(--text-primary);white-space:nowrap;text-align:right;">' + fmtSize(app.install_size || 0) + "</span>" +
          '<span style="color:var(--text-muted);font-size:11px;white-space:nowrap;">' + esc(app.install_date || "") + "</span>" +
          "</div>";
      }
      listEl.innerHTML = html;
      listEl.querySelectorAll(".am-item").forEach(function (row) {
        row.onclick = function (e) {
          const cb = this.querySelector("input");
          if (!cb) return;
          const app = apps[Number(this.getAttribute("data-idx"))];
          if (!app) return;
          if (e.target === cb) {
            app.checked = cb.checked;
          } else {
            app.checked = !app.checked;
            cb.checked = app.checked;
          }
        };
        row.onmouseenter = function () { this.style.background = "var(--bg-hover)"; };
        row.onmouseleave = function () { this.style.background = "transparent"; };
      });
      loadIcons();
      if (filterText.trim()) {
        totalEl.textContent = t("appmgr.total_filtered")
          .replace("{n}", list.length)
          .replace("{total}", apps.length)
          .replace("{size}", fmtSize(totalSize));
      } else {
        totalEl.textContent = t("appmgr.total").replace("{n}", apps.length).replace("{size}", fmtSize(totalSize));
      }
      uninstallBtn.disabled = false;
      adminBtn.disabled = false;
    }

    // Real shell icons are extracted lazily (one IPC call per app) and cached
    // by executable path, so re-opening the overlay stays instant.
    const iconCache = new Map();
    function loadIcons() {
      if (!window.__TAURI__ || !window.__TAURI__.invoke) return;
      listEl.querySelectorAll("img.am-icon").forEach(function (img) {
        const path = img.getAttribute("data-icon");
        if (!path) return;
        const fallback = img.nextElementSibling;
        function showFallback() {
          img.style.display = "none";
          if (fallback) fallback.style.display = "inline";
        }
        function showIcon(url) {
          img.src = url;
          img.style.display = "inline";
          if (fallback) fallback.style.display = "none";
        }
        if (iconCache.has(path)) {
          const cached = iconCache.get(path);
          if (cached) showIcon(cached); else showFallback();
          return;
        }
        window.__TAURI__.invoke("get_app_icon", { path: path })
          .then(function (res) {
            const url = typeof res === "string"
              ? res
              : (res && typeof res.data === "string" ? res.data : "");
            iconCache.set(path, url);
            if (url) showIcon(url); else showFallback();
          })
          .catch(function () { iconCache.set(path, ""); showFallback(); });
      });
    }

    function load() {
      statusEl.className = "am-status";
      statusEl.innerHTML = '<span class="smart-spinner"></span>' + t("appmgr.loading");
      uninstallBtn.disabled = true;
      adminBtn.disabled = true;
      updateBtn.textContent = "⬆ " + t("appmgr.update_all");
      window.__TAURI__
        .invoke("list_installed_apps")
        .then(function (res) {
          const appsArr = Array.isArray(res) ? res : (res && res.data ? res.data : []);
          apps = appsArr;
          render();
          statusEl.className = "am-status";
          statusEl.textContent = t("appmgr.found").replace("{n}", apps.length);
          // Fill update badges right away instead of waiting for the button.
          checkForUpdates(true);
        })
        .catch(function (e) {
          apps = [];
          listEl.innerHTML = '<div style="padding:30px;text-align:center;color:var(--text-muted);font-size:13px;">' + esc((window.__ || window.t || function (s) { return s; })("status.error_prefix") + (e && e.message ? e.message : e)) + "</div>";
          statusEl.className = "am-status err";
          statusEl.textContent = (window.__ || function (s) { return s; })("status.error");
        });
    }

    card.querySelector(".am-refresh").onclick = load;
    function setVisibleChecked(checked) {
      visibleApps().forEach(function (app) { app.checked = checked; });
      listEl.querySelectorAll(".am-item input").forEach(function (c) { c.checked = checked; });
    }
    card.querySelector(".am-select-all").onclick = function () { setVisibleChecked(true); };
    card.querySelector(".am-select-none").onclick = function () { setVisibleChecked(false); };

    const filterEl = card.querySelector(".am-filter");
    filterEl.oninput = function () {
      filterText = this.value;
      render();
    };

    // Clicking a column header sorts directly: a new column starts with its
    // natural direction, clicking the active column toggles ascending/descending.
    listEl.addEventListener("click", function (e) {
      const btn = e.target.closest(".am-sort-col");
      if (!btn) return;
      const key = btn.getAttribute("data-key");
      if (key === sortKey) {
        sortDir = -sortDir;
      } else {
        sortKey = key;
        sortDir = defaultSortDir(key);
      }
      render();
    });

    async function runUpdateCheck(silent) {
      const selected = selectedApps();
      statusEl.className = "am-status";
      statusEl.textContent = selected.length
        ? t("appmgr.checking_selected").replace("{n}", selected.length)
        : t("appmgr.checking_all");
      try {
        const res = await window.__TAURI__.invoke("check_app_updates");
        // IPC results are wrapped in JsonResult: { success, data }.
        const data = res && res.data ? res.data : res;
        if (!data || !data.supported) {
          const err = (data && data.error) || "";
          const msg = t("appmgr.update_unsupported").replace("{error}", err);
          statusEl.textContent = msg;
          if (!silent) window.showToast && window.showToast(msg, "warning");
          return 0;
        }
        const updates = Array.isArray(data.updates) ? data.updates : [];
        const target = selected.length ? selected : apps;
        for (let i = 0; i < apps.length; i++) {
          apps[i].update_available = "";
          apps[i].update_id = "";
          apps[i].update_source = "";
        }
        let matched = 0;
        for (let i = 0; i < target.length; i++) {
          const u = findUpdate(updates, target[i]);
          if (u) {
            target[i].update_available = u.available || "";
            target[i].update_id = u.id || "";
            target[i].update_source = u.source || "";
            matched++;
          }
        }
        render();
        updateBtn.textContent = "⬆ " + t("appmgr.update_all") + (matched ? " (" + matched + ")" : "");
        const msg = matched
          ? t("appmgr.updates_found").replace("{n}", matched)
          : t("appmgr.up_to_date");
        statusEl.textContent = msg;
        if (!silent) window.showToast && window.showToast(msg, matched ? "success" : "info");
        return matched;
      } catch (e) {
        const msg = t("appmgr.update_unsupported").replace(
          "{error}",
          e && e.message ? e.message : String(e),
        );
        statusEl.textContent = msg;
        if (!silent) window.showToast && window.showToast(msg, "warning");
        return 0;
      }
    }

    // Opening the manager starts the update check automatically; a second
    // click while it runs joins the same request instead of starting another.
    let checkPromise = null;
    function checkForUpdates(silent) {
      if (!checkPromise) {
        checkPromise = runUpdateCheck(silent === true).finally(function () {
          checkPromise = null;
        });
      }
      return checkPromise;
    }

    card.querySelector(".am-check-updates").onclick = async function () {
      const btn = this;
      btn.disabled = true;
      btn.textContent = "🔄 " + t("appmgr.checking_updates");
      await checkForUpdates();
      btn.disabled = false;
      btn.textContent = "🔄 " + t("appmgr.check_updates");
    };

    updateBtn.onclick = async function () {
      updateBtn.disabled = true;
      try {
        // First click without a prior check: discover updates automatically,
        // so "Update All" also works straight from opening the manager.
        if (!apps.some(function (a) { return a.update_id; })) {
          const checkBtn = card.querySelector(".am-check-updates");
          checkBtn.disabled = true;
          checkBtn.textContent = "🔄 " + t("appmgr.checking_updates");
          try {
            await checkForUpdates();
          } finally {
            checkBtn.disabled = false;
            checkBtn.textContent = "🔄 " + t("appmgr.check_updates");
          }
        }

        const selected = selectedApps().filter(function (a) { return a.update_id; });
        let targets = selected.length
          ? selected
          : apps.filter(function (a) { return a.update_id; });
        // Never update ourselves from here: the silent winget installer would
        // replace the package under the running window and close DiskRaptor.
        const selfTargets = targets.filter(function (a) {
          return (a.name || "").toLowerCase().indexOf("diskraptor") === 0;
        });
        targets = targets.filter(function (a) {
          return (a.name || "").toLowerCase().indexOf("diskraptor") !== 0;
        });
        if (selfTargets.length) {
          window.showToast &&
            window.showToast(t("appmgr.self_update_skipped"), "info");
        }
        if (targets.length === 0) {
          if (!selfTargets.length) {
            window.showToast && window.showToast(t("appmgr.no_updates_selected"), "info");
          }
          return;
        }
        const ok = await window.confirmDialog(
          t("appmgr.update_confirm").replace("{n}", targets.length) +
            "\n\n" +
            t("appmgr.update_running_warning"),
        );
        if (!ok) return;

        uninstallBtn.disabled = true;
        adminBtn.disabled = true;
        let done = 0;
        let failed = 0;
        let pending = 0;
        const failures = [];
        for (let i = 0; i < targets.length; i++) {
          const app = targets[i];
          statusEl.className = "am-status";
          statusEl.textContent = t("appmgr.updating")
            .replace("{n}", i + 1)
            .replace("{total}", targets.length)
            .replace("{name}", app.name || "");
          updateBtn.textContent = "⬆ " + (i + 1) + "/" + targets.length;
          try {
            const res = await window.__TAURI__.invoke("run_app_update", {
              id: app.update_id,
              source: app.update_source || "",
            });
            const payload = res && res.data ? res.data : res;
            if (payload && payload.success !== false) {
              if (payload.pending) {
                // App Store and package-installer updates finish outside
                // DiskRaptor. Keep the badge until the next check confirms the
                // installed version actually changed.
                pending++;
              } else {
                done++;
                app.update_available = "";
                app.update_id = "";
                app.update_source = "";
              }
            } else {
              failed++;
              const reason =
                (payload && (payload.error || payload.output)) ||
                (res && (res.error || res.output)) ||
                "";
              failures.push({ name: app.name || "?", error: reason });
              console.warn("Update failed:", app.name, res);
            }
          } catch (e) {
            failed++;
            const reason = e && e.message ? e.message : String(e);
            failures.push({ name: app.name || "?", error: reason });
            console.warn("Update failed:", app.name, e);
          }
        }
        const remaining = apps.filter(function (a) { return a.update_id; }).length;
        updateBtn.textContent =
          "⬆ " + t("appmgr.update_all") + (remaining ? " (" + remaining + ")" : "");
        render();
        const msg = pending
          ? t("appmgr.update_pending")
              .replace("{done}", done)
              .replace("{pending}", pending)
              .replace("{failed}", failed)
          : t("appmgr.update_done").replace("{done}", done).replace("{failed}", failed);
        statusEl.textContent = msg;
        const failureText = failures
          .map(function (f) { return "• " + f.name + ": " + f.error; })
          .join("\n");
        statusEl.title = failureText;
        window.showToast &&
          window.showToast(
            msg +
              (failures.length
                ? " – " + failures.map(function (f) { return f.name; }).join(", ")
                : ""),
            failed ? "warning" : pending ? "info" : "success",
          );
        if (failureText && window.alertDialog) {
          await window.alertDialog(t("appmgr.failures_title") + "\n\n" + failureText, { anchored: true });
        }
        uninstallBtn.disabled = false;
        adminBtn.disabled = false;
      } finally {
        updateBtn.disabled = false;
      }
    };

    function uninstallLabel(asAdmin) {
      return (
        (asAdmin ? "🛡️ " : "🗑️ ") +
        t(asAdmin ? "appmgr.uninstall_admin" : "appmgr.uninstall_selected")
      );
    }

    async function runUninstall(sel, asAdmin) {
      const btn = asAdmin ? adminBtn : uninstallBtn;
      const confirmText = (
        asAdmin
          ? t("appmgr.uninstall_admin_confirm")
          : t("appmgr.uninstall_confirm")
      ).replace("{n}", sel.length);
      const ok = await window.confirmDialog(confirmText);
      if (!ok) return;
      uninstallBtn.disabled = true;
      adminBtn.disabled = true;
      let done = 0, failed = 0;
      const failures = [];
      for (let si = 0; si < sel.length; si++) {
        const app = sel[si];
        btn.textContent = t("appmgr.uninstalling").replace("{n}", si + 1).replace("{total}", sel.length);
        try {
          const res = await window.__TAURI__.invoke("uninstall_app", {
            name: app.name || "",
            uninstallString: app.uninstall_string || "",
            quietUninstall: app.quiet_uninstall || "",
            isStoreApp: !!app.is_store_app,
            registryKey: app.registry_key || "",
            runAsAdmin: !!asAdmin,
            installLocation: app.install_location || "",
            packageId: app.package_id || "",
            packageSource: app.package_source || "",
          });
          if (res && res.success) {
            done++;
            // Drop the row immediately; load() below re-reads the real list.
            apps = apps.filter(function (a) { return a !== app; });
            render();
          } else {
            failed++;
            failures.push({
              name: app.name || "?",
              error: (res && (res.error || res.output)) || "",
            });
            console.warn("Uninstall failed:", app.name, res);
          }
        } catch (e) {
          failed++;
          failures.push({
            name: app.name || "?",
            error: e && e.message ? e.message : String(e),
          });
          console.warn("Uninstall failed:", app.name, e);
        }
      }
      const uninstallMsg = t("appmgr.uninstall_done")
        .replace("{done}", done)
        .replace("{failed}", failed);
      statusEl.textContent = uninstallMsg;
      const failureText = failures
        .map(function (f) { return "• " + f.name + ": " + f.error; })
        .join("\n");
      statusEl.title = failureText;
      window.showToast(
        uninstallMsg +
          (failures.length
            ? " – " + failures.map(function (f) { return f.name; }).join(", ")
            : ""),
        failed ? "warning" : "success",
      );
      if (failureText && window.alertDialog) {
        const adminHint = asAdmin ? "" : "\n\n" + t("appmgr.admin_hint");
        await window.alertDialog(
          t("appmgr.failures_title") + "\n\n" + failureText + adminHint,
          { anchored: true },
        );
      }
      btn.textContent = uninstallLabel(asAdmin);
      uninstallBtn.disabled = false;
      adminBtn.disabled = false;
      // Only reload when something was actually removed; otherwise keep the
      // error summary visible instead of replacing it with "N apps found".
      if (done > 0) load();
    }

    uninstallBtn.onclick = function () {
      const sel = selectedApps();
      if (sel.length === 0) {
        window.showToast && window.showToast(t("toast.nothing_selected"), "warning");
        return;
      }
      runUninstall(sel, false);
    };

    adminBtn.onclick = function () {
      const sel = selectedApps();
      if (sel.length === 0) {
        window.showToast && window.showToast(t("toast.nothing_selected"), "warning");
        return;
      }
      runUninstall(sel, true);
    };

    load();
  }

  window.app.openMemoryOptimizer = openMemoryOptimizer;
  window.app.openSmartTools = openSmartTools;
  window.app.openBrowserTools = openBrowserTools;
  window.app.openAppManager = openAppManager;
  window.app.fmtBytes = fmtBytes;
  window.app.fmtHours = fmtHours;
  window.app.mediaLabel = mediaLabel;
  window.app.fmtSize = fmtSize;
})();
