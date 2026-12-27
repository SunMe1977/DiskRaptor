/**
 * Duplicate File Scanner — progress overlay + results UI
 * Same animated popup style as the main tree scanner.
 */
/* eslint-disable no-redeclare */
class DupScanner {
  constructor() {
    this.overlay = null;
    this.resultsPanel = null;
    this._previewCache = new Map();
    this._previewPending = new Set();
    this._createUI();
  }

  // Lazy image thumbnail for duplicate rows (backend caps at 2 MB).
  _loadPreview(path, img) {
    if (!path || this._previewCache.has(path)) {
      if (this._previewCache.has(path)) img.src = this._previewCache.get(path);
      return;
    }
    if (this._previewPending.has(path) || !/\.(png|jpe?g|gif|bmp|webp)$/i.test(path)) return;
    // Client-side validation: reject empty, NUL-byte, or relative paths before IPC.
    if (typeof path !== "string" || path.trim() === "") return;
    if (path.indexOf("\0") >= 0) return;
    try {
      const pb = new URL(path, "file:///");
      if (!pb.pathname || pb.pathname === "/") return;
    } catch (_) {
      // Not a parseable URL; fall through and let the backend validate.
    }
    this._previewPending.add(path);
    const self = this;
    window.__TAURI__.invoke("get_file_preview", { path: path }).then(function (res) {
      self._previewPending.delete(path);
      const d = res && res.data ? res.data : res;
      if (d && d.base64) {
        const url = "data:" + (d.mime || "image/png") + ";base64," + d.base64;
        self._previewCache.set(path, url);
        img.src = url;
      }
    }).catch(function () {
      self._previewPending.delete(path);
    });
  }

  _createUI() {
    // ── Progress Overlay ──────────────────────────────
    this.overlay = document.createElement("div");
    this.overlay.id = "dup-progress-overlay";
    this.overlay.style.cssText = "display:none;position:fixed;inset:0;z-index:9998;background:rgba(0,0,0,0.6);backdrop-filter:blur(6px);align-items:center;justify-content:center;";
    this.overlay.innerHTML = `
      <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:16px;padding:32px 40px;max-width:480px;width:90%;text-align:center;box-shadow:0 16px 48px rgba(0,0,0,0.4);">
        <div style="font-size:40px;margin-bottom:12px;">🔍</div>
        <h3 style="margin:0 0 6px 0;font-size:16px;color:var(--text-primary);" data-i18n="dup.title">Scanning for Duplicates</h3>
        <p id="dup-progress-status" style="margin:0 0 20px 0;font-size:13px;color:var(--text-secondary);" data-i18n="dup.scanning">Scanning files...</p>
        <div style="display:flex;gap:20px;justify-content:center;margin-bottom:16px;">
          <div><div style="font-size:18px;font-weight:600;color:var(--text-primary);" id="dup-progress-files">0</div><div style="font-size:11px;color:var(--text-muted);" data-i18n="progress.files">Files</div></div>
          <div><div style="font-size:18px;font-weight:600;color:var(--text-primary);" id="dup-progress-groups">0</div><div style="font-size:11px;color:var(--text-muted);" data-i18n="dup.groups">Groups</div></div>
          <div><div style="font-size:18px;font-weight:600;color:var(--text-primary);" id="dup-progress-wasted">0 B</div><div style="font-size:11px;color:var(--text-muted);" data-i18n="dup.wasted">Wasted</div></div>
        </div>
        <div id="dup-progress-bar-wrap" style="width:100%;height:4px;background:var(--bg-tertiary);border-radius:2px;overflow:hidden;margin-bottom:16px;">
          <div id="dup-progress-bar" style="width:0%;height:100%;background:linear-gradient(90deg,var(--accent-green),var(--accent-green));border-radius:2px;transition:width 0.3s;"></div>
        </div>
        <div id="dup-progress-file" style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:16px;">—</div>
        <div style="display:flex;gap:8px;justify-content:center;">
          <button id="dup-cancel-btn" style="padding:8px 20px;font-size:13px;color:var(--text-primary);background:var(--bg-tertiary);border:1px solid var(--border);border-radius:6px;cursor:pointer;">✖ <span data-i18n="btn.cancel">Cancel</span></button>
        </div>
      </div>
    `;
    document.body.appendChild(this.overlay);

    // ── Results Panel ──────────────────────────────
    this.resultsPanel = document.createElement("div");
    this.resultsPanel.id = "dup-results-panel";
    this.resultsPanel.style.cssText = "display:none;margin-top:12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-secondary);overflow:hidden;";
    this.resultsPanel.innerHTML = `
      <div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
        <h3 style="margin:0;font-size:14px;color:var(--text-primary);" data-i18n="dup.results_title">🔍 Duplicate Files</h3>
        <span id="dup-summary" style="font-size:12px;color:var(--text-muted);"></span>
      </div>
      <div id="dup-groups-list" style="max-height:400px;overflow-y:auto;padding:8px;"></div>
      <div style="padding:8px 16px;border-top:1px solid var(--border);text-align:right;">
        <button id="dup-close-results" style="padding:6px 16px;font-size:12px;color:var(--text-primary);background:var(--bg-tertiary);border:1px solid var(--border);border-radius:4px;cursor:pointer;" data-i18n="trash.close">Close</button>
      </div>
    `;
    document.body.appendChild(this.resultsPanel);

    // ── Event wiring ──
    document.getElementById("dup-cancel-btn").onclick = () => this.cancel();
    document.getElementById("dup-close-results").onclick = () => {
      this.resultsPanel.style.display = "none";
    };
  }

  async start(path) {
    this.overlay.style.display = "flex";
    this.resultsPanel.style.display = "none";
    document.getElementById("dup-progress-bar").style.width = "0%";
    this._running = true;
    this._groups = [];

    try {
      await window.__TAURI__.invoke("find_duplicates", { path: path });
    } catch(e) {
      this._running = false;
      this.overlay.style.display = "none";
      console.error("Failed to start duplicate scan:", e);
      if (window.showToast) {
        window.showToast("Duplicate scan failed: " + (e && e.message ? e.message : String(e)), "error");
      }
      return;
    }

    const self = this;
    let pollInflight = false;
    const poll = setInterval(async function() {
      if (!self._running) { clearInterval(poll); return; }
      // Never stack IPC calls: skip this tick if the previous poll is still
      // awaiting the backend (slow disks / large scans).
      if (pollInflight) return;
      pollInflight = true;
      try {
        const stats = await window.__TAURI__.invoke("get_dup_stats", {});
        if (stats) {
          self._updateProgress(stats);
          if (stats.phase >= 4) {
            clearInterval(poll);
            self.overlay.style.display = "none";
            try {
              const data = await window.__TAURI__.invoke("get_dup_result", {});
              if (data && data.groups) {
                self._showResults(data);
              }
            } catch(e) {
              console.error("Failed to get dup result:", e);
            }
          } else if (stats.phase === 0) {
            clearInterval(poll);
            self.overlay.style.display = "none";
          }
        }
      } catch (e) { console.debug("[DiskRaptor]", e); }
      finally { pollInflight = false; }
    }, 500);
  }

  async cancel() {
    this._running = false;
    await window.__TAURI__.invoke("cancel_dup_scan", {}).catch(function(){});
    // Poll for result until available (thread may still be cleaning up)
    let data = null;
    for (let ci = 0; ci < 30; ci++) {
      await new Promise(function(r) { setTimeout(r, 100); });
      try {
        data = await window.__TAURI__.invoke("get_dup_result", {}).catch(function(){return null;});
        // data is valid if it has 'groups' (even empty array is valid)
        if (data && data.groups !== undefined) break;
        data = null;
      } catch (e) { console.debug("[DiskRaptor]", e); }
    }
    if (data && data.groups) {
      this._showResults(data, true);
    } else {
      this._showResults({ groups: [], totalFilesScanned: (data && data.filesScanned) || 0, cancelled: true }, true);
    }
    this.overlay.style.display = "none";
  }

  _updateProgress(stats) {
    const files = document.getElementById("dup-progress-files");
    const groups = document.getElementById("dup-progress-groups");
    const wasted = document.getElementById("dup-progress-wasted");
    const status = document.getElementById("dup-progress-status");
    const bar = document.getElementById("dup-progress-bar");
    const file = document.getElementById("dup-progress-file");

    if (files) files.textContent = (stats.filesScanned || 0).toLocaleString();
    if (groups) groups.textContent = (stats.groups || 0).toLocaleString();
    if (wasted) wasted.textContent = this._fmtSize(stats.wastedBytes || 0);
    if (file) file.textContent = stats.currentFile || "";
    if (status) {
      const t = window.t;
      if (stats.phase === 3) status.textContent = t("dup.processing");
      else if (stats.phase === 2) status.textContent = t("dup.hashing");
      else status.textContent = t("dup.scanning");
    }
    // Phase-based progress bar
    if (bar) {
      const scanned = stats.filesScanned || 0;
      let pct;
      if (stats.phase === 1) pct = Math.min(33, (scanned / 5000) * 33);
      else if (stats.phase === 2) pct = Math.min(66, 33 + (scanned / 5000) * 33);
      else if (stats.phase === 3) pct = 95;
      else pct = Math.min(95, (scanned / 10000) * 100);
      bar.style.width = pct + "%";
    }
  }

  _showResults(data, cancelled) {
    const list = document.getElementById("dup-groups-list");
    const summary = document.getElementById("dup-summary");
    list.replaceChildren();

    const groups = data.groups || [];
    const t = window.t;
    let headerText = groups.length + " groups \u00B7 " + this._fmtSize(data.wastedBytes || 0) + " reclaimable";
    if (cancelled && groups.length > 0) {
      headerText = "⚠ " + t("dup.cancelled") + " \u2014 " + headerText + " (partial)";
    } else if (cancelled) {
      headerText = t("dup.cancelled") + " \u2014 " + t("dup.no_duplicates");
    }

    if (groups.length === 0) {
      list.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-muted);font-size:14px;">\u2728 ' + (cancelled ? t("dup.cancelled") : t("dup.no_duplicates")) + '</div>';
      if (summary) summary.textContent = headerText;
      this.resultsPanel.style.display = "block";
      return;
    }

    if (summary) summary.textContent = headerText;

    // Add delete selected button
    const toolbar = document.createElement("div");
    toolbar.style.cssText = "padding:10px 16px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;background:var(--bg-tertiary);flex-wrap:wrap;gap:6px;";
    toolbar.innerHTML = `
      <span style="font-size:13px;color:var(--text-primary);font-weight:500;">\uD83D\uDD0D <span id="dup-selected-count">0</span> <span data-i18n="dup.files_selected">files selected to delete</span> \u00B7 <span style="color:var(--accent-red);">${this._fmtSize(data.wastedBytes || 0)} <span data-i18n="dup.reclaimable">reclaimable</span></span></span>
      <span style="display:flex;gap:6px;align-items:center;">
        <button id="dup-select-none" style="padding:6px 12px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-secondary);color:var(--text-primary);cursor:pointer;"><span data-i18n="dup.select_none">Select None</span></button>
        <button id="dup-select-all" style="padding:6px 12px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-secondary);color:var(--text-primary);cursor:pointer;"><span data-i18n="trash.select_all">Select All</span></button>
        <button id="dup-keep-largest" style="padding:6px 12px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-secondary);color:var(--text-primary);cursor:pointer;" title="Keep the largest copy in each group" data-i18n-title="dup.keep_largest_title"><span data-i18n="dup.keep_largest">Keep Largest</span></button>
        <button id="dup-delete-btn" style="padding:8px 20px;font-size:13px;font-weight:600;color:#fff;background:linear-gradient(135deg,#da3633,var(--accent-red));border:none;border-radius:6px;cursor:pointer;box-shadow:0 2px 8px rgba(248,81,73,0.3);">\uD83D\uDDD1 <span data-i18n="action.move_selected_to_trash">Move Selected to Trash</span></button>
      </span>
      <div id="dup-delete-progress" style="display:none;flex-basis:100%;height:6px;border-radius:4px;background:var(--bg-tertiary);overflow:hidden;margin-top:6px;"><div id="dup-delete-progress-fill" style="height:100%;width:0%;background:linear-gradient(90deg,#da3633,#f85149);transition:width 0.2s;"></div></div>
    `;
    list.appendChild(toolbar);

    const self = this;
    const checkStates = {}; // groupIndex -> set of file indices to delete
    let totalChecked = 0;

    function updateSelectedCount() {
      const el = document.getElementById("dup-selected-count");
      if (el) el.textContent = totalChecked;
    }

    // Select None: uncheck everything
    const selNone = document.getElementById("dup-select-none");
    if (selNone) {
      selNone.onclick = function () {
        for (const sg in checkStates) checkStates[sg] = new Set();
        totalChecked = 0;
        list.querySelectorAll('#dup-groups-list input[type="checkbox"]').forEach(function (cb) { cb.checked = false; });
        updateSelectedCount();
      };
    }
    // Select All: keep one copy per group, select the rest
    const selAll = document.getElementById("dup-select-all");
    if (selAll) {
      selAll.onclick = function () {
        totalChecked = 0;
        groups.forEach(function (g, gi) {
          checkStates[gi] = new Set();
          for (let fi = 1; fi < g.files.length; fi++) { checkStates[gi].add(fi); totalChecked++; }
        });
        list.querySelectorAll('.dup-group-body input[type="checkbox"]').forEach(function (cb, ci) {
          cb.checked = true;
        });
        groups.forEach(function (g, gi) {
          const card = list.querySelectorAll(".dup-group-card")[gi];
          if (card) {
            const cbs = card.querySelectorAll('input[type="checkbox"]');
            for (let fi = 0; fi < g.files.length; fi++) {
              if (cbs[fi]) cbs[fi].checked = fi > 0;
            }
          }
        });
        updateSelectedCount();
      };
    }

    // Keep Largest: keep the biggest copy per group, select the rest
    const keepLargest = document.getElementById("dup-keep-largest");
    if (keepLargest) {
      keepLargest.onclick = function () {
        totalChecked = 0;
        groups.forEach(function (g, gi) {
          checkStates[gi] = new Set();
          let maxIdx = 0;
          for (let fi = 1; fi < g.files.length; fi++) {
            if ((g.files[fi].size || 0) > (g.files[maxIdx].size || 0)) maxIdx = fi;
          }
          for (let fi = 0; fi < g.files.length; fi++) {
            if (fi !== maxIdx) { checkStates[gi].add(fi); totalChecked++; }
          }
          const card = list.querySelectorAll(".dup-group-card")[gi];
          if (card) {
            const cbs = card.querySelectorAll('input[type="checkbox"]');
            for (let fi = 0; fi < g.files.length; fi++) {
              if (cbs[fi]) cbs[fi].checked = fi !== maxIdx;
            }
          }
        });
        updateSelectedCount();
      };
    }

    groups.forEach(function(g, gi) {
      // Pre-select all except the first file (keep one copy)
      const preSelected = [];
      for (let fi = 1; fi < g.files.length; fi++) preSelected.push(fi);
      checkStates[gi] = new Set(preSelected);
      totalChecked += preSelected.length;

      const card = document.createElement("div");
      card.className = "dup-group-card";
      card.style.cssText = "margin-bottom:8px;border:1px solid var(--border);border-radius:8px;overflow:hidden;opacity:0;transform:translateY(10px);transition:opacity 0.3s,transform 0.3s;";

      const header = document.createElement("div");
      header.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:var(--bg-tertiary);cursor:pointer;user-select:none;";
      header.innerHTML = `
        <span style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-primary);font-weight:500;"><input type="checkbox" id="selall-${gi}" style="width:14px;height:14px;cursor:pointer;accent-color:var(--accent-red);"> \uD83D\uDCC1 ${g.count} ${window.t("duplicates.copies")} \u00B7 ${g.sizeHuman || self._fmtSize(g.size)} each</span>
        <span style="font-size:12px;color:var(--text-muted);">\u267B ${g.wastedHuman || self._fmtSize(g.wasted)} <span style="color:var(--accent-red);">reclaimable</span></span>
      `;
      card.appendChild(header);
      // Select-all checkbox in header
      const selAll = header.querySelector("input");
      selAll.checked = true; // all except first are selected by default
      selAll.onclick = function(e) {
        e.stopPropagation();
        const checked = selAll.checked;
        checkStates[gi] = new Set();
        totalChecked = 0;
        // Recalculate total and update checkboxes
        g.files.forEach(function(fp, fi) {
          const cb = body.querySelectorAll('input[type="checkbox"]')[fi];
          if (cb) {
            if (checked && fi > 0) { // don't select first (keep one)
              cb.checked = true;
              checkStates[gi].add(fi);
            } else {
              cb.checked = fi === 0; // always keep first checked (but excluded)
            }
          }
        });
        if (checked) {
          for (let fi = 1; fi < g.files.length; fi++) checkStates[gi].add(fi);
        }
        totalChecked = 0;
        for (const sg in checkStates) totalChecked += checkStates[sg].size;
        updateSelectedCount();
      };

      const body = document.createElement("div");
      body.className = "dup-group-body";
      body.style.cssText = "padding:4px 0;background:var(--bg-secondary);";

      (g.files || []).forEach(function(fp, fi) {
        const checked = preSelected.indexOf(fi) >= 0;
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:8px;padding:6px 14px;border-radius:0;font-size:12px;color:var(--text-secondary);transition:background 0.15s;";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = checked;
        cb.style.cssText = "width:15px;height:15px;cursor:pointer;accent-color:var(--accent-red);flex-shrink:0;";
        const kindSpan = document.createElement("span");
        kindSpan.textContent = fi === 0 ? "\uD83D\uDD19 " + window.t("duplicates.keep") : "\uD83D\uDDD1";
        kindSpan.style.cssText = "color:var(--text-muted);font-size:10px;width:20px;flex-shrink:0;";
        let thumb = null;
        if (/\.(png|jpe?g|gif|bmp|webp)$/i.test(fp || "")) {
          thumb = document.createElement("img");
          thumb.alt = "";
          thumb.title = fp;
          thumb.style.cssText = "width:40px;height:40px;object-fit:cover;border-radius:4px;flex-shrink:0;background:var(--bg-tertiary);cursor:zoom-in;";
          thumb.onclick = function (ev) {
            ev.stopPropagation();
            window.__TAURI__.invoke("open_explorer", { path: fp }).catch(function () {});
          };
          self._loadPreview(fp, thumb);
        }
        const pathSpan = document.createElement("span");
        pathSpan.textContent = fp;
        pathSpan.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;";
        const sizeSpan = document.createElement("span");
        sizeSpan.textContent = self._fmtSize(g.size);
        sizeSpan.style.cssText = "color:var(--text-muted);font-size:10px;";
        row.appendChild(cb);
        row.appendChild(kindSpan);
        if (thumb) row.appendChild(thumb);
        row.appendChild(pathSpan);
        row.appendChild(sizeSpan);
        // Event delegation: single listener on `body` handles all row clicks,
        // checkbox toggles and hover — no per-row listener allocation.
        row.dataset.groupIdx = String(gi);
        row.dataset.fileIdx = String(fi);
        row.dataset.cbChecked = String(checked);
        cb.dataset.groupIdx = String(gi);
        cb.dataset.fileIdx = String(fi);
        body.appendChild(row);
      });
      card.appendChild(body);

      // Delegated click/toggle handler for this group body (set once).
      body.onclick = function(e) {
        const cb = e.target.closest('input[type="checkbox"]');
        if (cb) {
          const gi = Number(cb.dataset.groupIdx);
          const fi = Number(cb.dataset.fileIdx);
          if (cb.checked) {
            checkStates[gi] = checkStates[gi] || new Set();
            checkStates[gi].add(fi);
            totalChecked++;
          } else {
            const s = checkStates[gi];
            if (s) { s.delete(fi); totalChecked--; }
          }
          updateSelectedCount();
          return;
        }
        // Row click (not on the checkbox): toggle that row's checkbox.
        const row = e.target.closest('[data-group-idx]');
        if (row) {
          const rowCb = row.querySelector('input[type="checkbox"]');
          if (rowCb) {
            rowCb.checked = !rowCb.checked;
            const gi = Number(rowCb.dataset.groupIdx);
            const fi = Number(rowCb.dataset.fileIdx);
            if (rowCb.checked) {
              checkStates[gi] = checkStates[gi] || new Set();
              checkStates[gi].add(fi);
              totalChecked++;
            } else {
              const s = checkStates[gi];
              if (s) { s.delete(fi); totalChecked--; }
            }
            updateSelectedCount();
          }
        }
      };
      body.onmouseover = function(e) {
        const row = e.target.closest('[data-group-idx]');
        if (row) row.style.background = "var(--bg-hover)";
      };
      body.onmouseout = function(e) {
        const row = e.target.closest('[data-group-idx]');
        if (row) row.style.background = "transparent";
      };

      // Toggle expand
      let expanded = true;
      header.onclick = function() {
        expanded = !expanded;
        body.style.display = expanded ? "block" : "none";
        header.querySelector('span:first-child').textContent = (expanded ? '\u25BC' : '\u25B6') + ' ' + g.count + ' ' + window.t("duplicates.copies");
      };

      list.appendChild(card);

      // Animate cards appearing one by one
      (function(cardEl, delay) {
        setTimeout(function() {
          cardEl.style.opacity = "1";
          cardEl.style.transform = "translateY(0)";
        }, delay);
      })(card, gi * 120);
    });

    updateSelectedCount();

    // Render duplicate groups in pages.  A directory with tens of thousands
    // of matching groups must not create an equally large DOM in one frame.
    if (data.hasMore) {
      const more = document.createElement("button");
      more.type = "button";
      more.textContent = window.t("duplicates.load_more");
      more.style.cssText = "display:block;margin:12px auto;padding:7px 14px;border:1px solid var(--border);border-radius:6px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;";
      more.onclick = async function () {
        more.disabled = true;
        more.textContent = window.t("duplicates.loading");
        try {
          const next = await window.__TAURI__.invoke("get_dup_result", {
            offset: (data.offset || 0) + groups.length,
            limit: 100,
          });
          if (!next || !Array.isArray(next.groups)) throw new Error("Invalid duplicate result page");
          self._showResults({
            groups: groups.concat(next.groups),
            offset: data.offset || 0,
            totalGroups: next.totalGroups,
            hasMore: next.hasMore,
            wastedBytes: next.wastedBytes || data.wastedBytes,
          }, cancelled);
        } catch (e) {
          more.disabled = false;
          more.textContent = window.t("duplicates.retry");
          console.error("Failed to load duplicate result page:", e);
        }
      };
      list.appendChild(more);
    }

    // Delete button handler
    document.getElementById("dup-delete-btn").onclick = async function() {
      const toDelete = [];
      groups.forEach(function(g, gi) {
        const selected = checkStates[gi];
        if (!selected) return;
        selected.forEach(function(fi) {
          if (g.files[fi]) toDelete.push(g.files[fi]);
        });
      });

       if (toDelete.length === 0) {
         window.alertDialog("No files selected.");
         return;
       }

      // Move in parallel batches with status updates
      const delBtn = document.getElementById("dup-delete-btn");
      delBtn.disabled = true;
      const _t = window.t;
      delBtn.textContent = _t("status.moving_to_trash");
      const progWrap = document.getElementById("dup-delete-progress");
      const progFill = document.getElementById("dup-delete-progress-fill");
      if (progWrap) progWrap.style.display = "block";

      const BATCH = 10;
      let done = 0;
      let failed = 0;
      async function deleteBatch(start) {
        if (start >= toDelete.length) return;
        const batch = toDelete.slice(start, start + BATCH);
        const results = await Promise.allSettled(
           batch.map(function (p) {
             return window.app.deletePath(p);
          }),
        );
        results.forEach(function (r) {
          if (r.status === "fulfilled" && r.value && r.value.success === false) failed++;
          else if (r.status === "rejected") failed++;
        });
        done += batch.length;
        delBtn.textContent = _t("status.moving_progress")
          .replace("{done}", Math.min(done, toDelete.length))
          .replace("{total}", toDelete.length);
        if (progFill) progFill.style.width = Math.round((done / toDelete.length) * 100) + "%";
        await deleteBatch(start + BATCH);
      }
      deleteBatch(0).then(function () {
        if (progWrap) { progWrap.style.display = "none"; if (progFill) progFill.style.width = "0%"; }
        if (failed > 0) {
          delBtn.textContent = "\u26A0 " + window.t("duplicates.delete_warning").replace("{n}", done).replace("{m}", failed);
        } else {
          delBtn.textContent = "\u2705 " + window.t("duplicates.delete_success").replace("{n}", done);
          delBtn.style.background = "var(--accent-green)";
        }
      });
    };

    this.resultsPanel.style.display = "block";
  }

  _fmtSize(bytes) {
    if (this._fmtCache && this._fmtCache.has(bytes)) return this._fmtCache.get(bytes);
    const s = window.fmtSize(bytes);
    if (!this._fmtCache) this._fmtCache = new Map();
    this._fmtCache.set(bytes, s);
    return s;
  }
}
