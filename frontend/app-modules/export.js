(function () {
  "use strict";
  // Sentinel used by the tree arena to mark a node with no parent (root).
  const ROOT_PARENT = 4294967295;
  window.app = window.app || {};

  /**
 * Initialize the export module: wire the export button to a format
 * selection dialog and generate CSV/JSON/HTML reports.
 * @param {Object} refs - Module references.
 * @param {HTMLInputElement} refs.scanPath - The scan path input element.
 * @param {HTMLButtonElement} refs.btnExport - The export button element.
 * @param {Object} refs.loader - The scan loader object.
 */
window.app.initExport = function (refs) {
    const state = window.app.state;
    const { scanPath, btnExport, loader } = refs;

    btnExport.addEventListener("click", async function () {
      try {
        const choice = await exportDialog();
        if (!choice) return;
        const fmt = choice.format;
        const includeSummary = choice.includeSummary !== false;
        const includeChart = choice.includeChart !== false;
        const stats = state.currentStats || {};
        const scanPathVal = scanPath.value || "";
        const nodes = loader.allNodes || [];
        const topN = choice.topN > 0 ? Math.min(choice.topN, nodes.length) : nodes.length;

        if (fmt === "CSV") {
          let csv = "Path,Size,File Count,Dir Count,Type\n";
          for (let ni = 0; ni < topN; ni++) {
            const n = nodes[ni];
            if (!n) continue;
            let fullPath = scanPathVal;
            if (n.name && n.name !== scanPathVal) {
              const parts = [n.name];
              let p = n.parent;
              let safety = 0;
              while (p !== ROOT_PARENT && p !== undefined && safety < 1000) {
                const parent = nodes[p];
                if (parent && parent.name) parts.unshift(parent.name);
                p = parent ? parent.parent : ROOT_PARENT;
                safety++;
              }
              fullPath = scanPathVal + "/" + parts.join("/");
            }
            const esc = function (v) {
              let s = String(v);
              // Formula injection: a cell starting with =, +, -, @ (or a
              // tab/CR before one) executes as a formula when the CSV is
              // opened in a spreadsheet. A file literally named
              // "=cmd|..." in a scanned tree must stay inert text.
              if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
              if (s.indexOf(",") >= 0 || s.indexOf('"') >= 0 || s.indexOf("\n") >= 0 || s.indexOf("\r") >= 0) {
                return '"' + s.replace(/"/g, '""') + '"';
              }
              return s;
            };
            csv +=
              esc(fullPath) +
              "," +
              (n.size || 0) +
              "," +
              (n.file_count || 0) +
              "," +
              (n.dir_count || 0) +
              "," +
              (n.node_type === 1 ? "File" : "Directory") +
              "\n";
          }
          downloadBlob(new Blob([csv], { type: "text/csv" }), "diskraptor-export-" + Date.now() + ".csv");
        } else if (fmt === "JSON") {
          const allNodes = nodes.slice(0, topN).map(function (n, i) {
            return { index: i, name: n && n.name, size: n && n.size, file_count: n && n.file_count, dir_count: n && n.dir_count, type: n && n.node_type === 1 ? "File" : "Directory" };
          });
          const safeStats = stats ? JSON.parse(JSON.stringify(stats)) : {};
          const json = JSON.stringify(
            {
              export_time: new Date().toISOString(),
              scan_path: scanPathVal,
              stats: safeStats,
              nodes: allNodes,
            },
            null,
            2,
          );
          downloadBlob(new Blob([json], { type: "application/json" }), "diskraptor-export-" + Date.now() + ".json");
        } else {
          let fileRows = "";
          for (let ni = 0; ni < topN && ni < 500; ni++) {
            const hn = nodes[ni];
            if (!hn) continue;
            fileRows +=
              "<tr><td>" +
              escHtml(hn.name || "") +
              "</td><td>" +
              (hn.size || 0) +
              "</td></tr>\n";
          }
          let chartData = "";
          try {
            const svg = document.querySelector("#diagram-container canvas");
            chartData = svg ? svg.toDataURL() : "";
          } catch (e) { console.debug("[DiskRaptor]", e); }
          const summaryBlock = includeSummary
            ? '<div style="margin:16px 0;padding:12px 14px;background:#f6f8fa;border:1px solid #e5e7eb;border-radius:8px;">' +
              '<strong>Summary</strong><br/>' +
              'Files: ' + (stats.total_files || 0) + '<br/>' +
              'Dirs: ' + (stats.total_dirs || 0) + '<br/>' +
              'Size: ' + (stats.size_human || '0 B') +
              '</div>'
            : "";
          const chartBlock = includeChart && chartData
            ? '<div style="margin:16px 0;"><img src="' + chartData + '" style="max-width:600px;border-radius:8px;border:1px solid #e5e7eb;"></div>'
            : "";
          const brand = "DiskRaptor";
          const htmlReport =
            '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + brand + ' Report</title><style>body{font-family:sans-serif;margin:20px;color:#333}h1{color:#2ea043}table{border-collapse:collapse;width:100%}th,td{padding:6px 10px;text-align:left;border-bottom:1px solid #eee}th{background:#f5f5f5}</style></head><body>' +
            "<h1>🦖 " + brand + " Report</h1>" +
            "<p>Path: " + escHtml(scanPathVal) + "</p>" +
            summaryBlock +
            chartBlock +
            "<h2>Files</h2><table><tr><th>Name</th><th>Size</th></tr>" +
            fileRows +
            "</table>" +
            '<p style="color:#999;font-size:11px;margin-top:20px;">Generated by ' + brand + "</p></body></html>";
          downloadBlob(new Blob([htmlReport], { type: "text/html" }), "diskraptor-report-" + Date.now() + ".html");
        }
        const statusBarEl = document.querySelector(".status-bar");
        if (statusBarEl) statusBarEl.textContent = (
          window.__ || function (s) { return s; }
        )("status.exported").replace("{fmt}", fmt);
      } catch (err) {
        console.error("Export failed:", err);
        const t = window.__ || function (s) { return s; };
        window.showToast(t("toast.export_failed").replace("{err}", err), "error");
      }
    });

    function downloadBlob(blob, name) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      // Some webviews never start the download for a detached anchor, and
      // revoking the object URL immediately after click() can cancel it
      // before the browser has fetched the blob. Attach, click, and defer
      // the revoke instead.
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    // Shared escaping lives in format.js; keep a local fallback only for
    // the (not expected) case that it failed to load first.
    function escHtml(s) {
      if (typeof window.escHtml === "function") return window.escHtml(s);
      return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    function exportDialog() {
      return new Promise(function (resolve) {
        const preset = localStorage.getItem("diskraptor-export-preset") || "CSV";
        const ov = document.createElement("div");
        ov.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;";
        const card = document.createElement("div");
        card.style.cssText = "background:var(--bg-secondary);border:1px solid var(--border);border-radius:12px;max-width:360px;width:90%;overflow:hidden;box-shadow:0 16px 48px rgba(0,0,0,0.4);";
        card.innerHTML =
          '<div style="padding:12px 16px;border-bottom:1px solid var(--border);font-size:14px;font-weight:600;">📄 Export</div>' +
          '<div style="padding:16px;display:flex;flex-direction:column;gap:12px;">' +
          '<label style="font-size:12px;color:var(--text-secondary);">Format</label>' +
          '<select id="exp-format" style="padding:7px 10px;font-size:13px;border:1px solid var(--border);border-radius:6px;background:var(--bg-primary);color:var(--text-primary);">' +
          '<option value="CSV"' + (preset === "CSV" ? " selected" : "") + '>CSV</option>' +
          '<option value="JSON"' + (preset === "JSON" ? " selected" : "") + '>JSON</option>' +
          '<option value="HTML"' + (preset === "HTML" ? " selected" : "") + '>HTML Report</option>' +
          '</select>' +
          '<label style="font-size:12px;color:var(--text-secondary);">Rows (0 = all)</label>' +
          '<input id="exp-rows" type="number" min="0" value="0" style="padding:7px 10px;font-size:13px;border:1px solid var(--border);border-radius:6px;background:var(--bg-primary);color:var(--text-primary);" />' +
          '<label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary);"><input id="exp-summary" type="checkbox" checked /> <span data-i18n="export.include_summary">Include summary block</span></label>' +
          '<label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary);"><input id="exp-chart" type="checkbox" checked /> <span data-i18n="export.include_chart">Include chart snapshot</span></label>' +
          '<div style="font-size:11px;color:var(--text-muted);" data-i18n="export.remembered">Your last export format is remembered for next time.</div>' +
          '</div>' +
          '<div style="padding:10px 16px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:8px;">' +
          '<button id="exp-cancel" style="padding:6px 14px;font-size:12px;border:1px solid var(--border);border-radius:6px;background:var(--bg-tertiary);color:var(--text-primary);cursor:pointer;"><span data-i18n="btn.cancel">Cancel</span></button>' +
          '<button id="exp-ok" style="padding:6px 16px;font-size:12px;border:none;border-radius:6px;background:linear-gradient(135deg,#238636,#2ea043);color:#fff;cursor:pointer;font-weight:600;"><span data-i18n="btn.export">Export</span></button>' +
          '</div>';
        ov.appendChild(card);
        document.body.appendChild(ov);
        function close() { if (ov.parentNode) ov.parentNode.removeChild(ov); }
        function submit() {
          const format = card.querySelector("#exp-format").value;
          const rows = parseInt(card.querySelector("#exp-rows").value) || 0;
          const includeSummary = card.querySelector("#exp-summary").checked;
          const includeChart = card.querySelector("#exp-chart").checked;
          localStorage.setItem("diskraptor-export-preset", format);
          close();
          resolve({ format: format, topN: rows, includeSummary: includeSummary, includeChart: includeChart });
        }
        card.querySelector("#exp-cancel").onclick = function () { close(); resolve(null); };
        card.querySelector("#exp-ok").onclick = submit;
        ov.onclick = function (e) { if (e.target === ov) { close(); resolve(null); } };
        card.querySelector("#exp-rows").addEventListener("keydown", function (e) { if (e.key === "Enter") submit(); });
      });
    }
  };
})();
