/**
 * Real-Playwright coverage for every extra-menu button.
 *
 * Unlike the CDP harnesses (test_menus_ui.mjs etc., which mostly assert menu
 * items *exist* and click via dispatched JS events), this spec drives the
 * production frontend (frontend-dist) in Chromium with Playwright locators:
 * every Tools-menu item, the drive picker, language menu, favorites menu,
 * diagram-mode and type-filter buttons get a real user-style click plus an
 * observable-effect assertion (dialog/overlay/invoke/download/toast).
 * The Tauri bridge is mocked in-page (window.__TAURI__ injected before the
 * bundle loads); invoke calls are recorded for assertions.
 *
 * Requires a built frontend-dist (npm run build:frontend).
 * Run: npm run test:menus:playwright
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";

const DIST_INDEX = fileURLToPath(new URL("../frontend-dist/index.html", import.meta.url));

async function launch() {
  try {
    return await chromium.launch();
  } catch {
    try {
      return await chromium.launch({ channel: "msedge" });
    } catch {
      return await chromium.launch({ channel: "chromium" });
    }
  }
}

function mockInit(settings) {
  window.__mockSettings = settings || {};
  window.__mockCalls = [];
  async function mockInvoke(cmd, args) {
    window.__mockCalls.push({ cmd, args: args || {} });
    switch (cmd) {
      case "load_settings":
        return window.__mockSettings;
      case "get_tauri_api_version":
        return { version: "2.0.0" };
      case "get_home_dir":
        return "C:\\Users\\mock";
      case "get_app_info":
        return { name: "DiskRaptor", version: "1.0.60", author: "mock", description: "mock", os: "windows", arch: "x86_64" };
      case "check_for_updates":
        return { available: false, update_available: false, latest_version: null };
      case "is_sandboxed":
        return { sandboxed: false };
      case "get_autostart":
        return false;
      case "list_drives":
        return [
          { path: "C:\\", name: "Mock C", type: "local", total_bytes: 500000000000, used_bytes: 200000000000, free_bytes: 300000000000, usage_pct: 40, percentFull: 40 },
          { path: "D:\\", name: "Mock D", type: "local", total_bytes: 1000000000000, used_bytes: 100000000000, free_bytes: 900000000000, usage_pct: 10, percentFull: 10 },
        ];
      case "get_volume_stats":
        return [];
      case "pick_directory":
        return null;
      case "get_dir_stats":
        return { data: { total_bytes: 1234567 }, total_bytes: 1234567 };
      case "get_trash_path":
        return "C:\\$Recycle.Bin";
      case "list_trash":
        return [];
      case "start_scan":
        return { scan_id: 991, error: null };
      case "get_scan_progress":
        return {
          is_running: false, phase: 3, termination: "completed",
          files_found: 3, dirs_found: 1, bytes_found: 4096, elapsed_secs: 1,
          errors: [], error: null, data: { errors: [], errors_summary: null },
        };
      case "get_scan_result":
        return {
          success: true,
          stats: { total_files: 3, total_dirs: 1, total_size: 4096, size_human: "4 KB", scan_time_ms: 10, termination: "completed", top_files: [], file_type_breakdown: [] },
          root_info: { total_nodes: 3, total_chunks: 1 },
        };
      case "get_chunk":
        return { nodes: [], chunk_index: 0, total_chunks: 1 };
      case "get_children":
        return { children: [] };
      case "get_stats":
        return { total_files: 3, total_dirs: 1, total_size: 4096 };
      case "get_memory_info":
        return { total: 17179869184, available: 8589934592, used: 8589934592, free: 8589934592, percentUsed: 50 };
      case "list_processes":
        return [];
      case "list_disks":
        return [{ id: "0", name: "MOCK SSD", device: "mock0", model: "MockSSD 1TB", serial: "MOCK123", capacity: 1000204886016, size: 1000204886016, temperature: 35, healthy: true }];
      case "get_smart_status":
        return { id: "0", healthy: true, overall_health: "PASSED", temperature: 35, power_on_hours: 100, power_cycles: 10, wear_level: 0, available_spare: 100, percentage_used: 1, attributes: [], data: { healthy: true, attributes: [] } };
      case "list_browser_data":
        return [];
      case "list_installed_apps":
        return [];
      case "check_app_updates":
        return [];
      case "get_setting":
        return args && args.default !== undefined ? args.default : null;
      default:
        return {};
    }
  }
  const unlisten = function () {};
  unlisten.listener = unlisten;
  window.__TAURI__ = {
    invoke: mockInvoke,
    core: { invoke: mockInvoke },
    listen: async () => unlisten,
    event: { listen: async () => unlisten },
  };
}

const browser = await launch();
let passed = 0;
let failed = 0;

async function test(name, settings, fn) {
  const page = await browser.newPage({ locale: "en-US", viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e && e.message ? e.message : e)));
  await page.addInitScript(mockInit, { welcome_dismissed: true, tips_dismissed: true, ...(settings || {}) });
  try {
    await page.goto(DIST_INDEX);
    await page.locator("#btn-tools").waitFor({ state: "visible", timeout: 15000 });
    await fn(page);
    assert.deepEqual(errors, [], `page errors: ${errors.join(" | ")}`);
    console.log(`PASS ${name}`);
    passed++;
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message}`);
    if (errors.length) console.log(`  pageerrors: ${errors.join(" | ")}`);
    failed++;
  } finally {
    await page.close().catch(() => {});
  }
}

const calls = (page, cmd) =>
  page.evaluate((c) => (window.__mockCalls || []).filter((x) => x.cmd === c), cmd);
const callArgs = async (page, cmd) => (await calls(page, cmd)).map((c) => c.args);

async function openTools(page) {
  await page.locator("#btn-tools").click();
  await page.waitForSelector("#tools-menu.active", { timeout: 5000 });
}
async function clickTool(page, action) {
  await openTools(page);
  await page.locator(`.tools-item[data-action="${action}"]`).click();
}
// ---- Tools menu: one real click per item --------------------------------

await test("tools/exit invokes exit_app", {}, async (page) => {
  await clickTool(page, "exit");
  await page.waitForFunction(() =>
    (window.__mockCalls || []).some((c) => c.cmd === "exit_app"));
});

await test("tools/open-current previews then cancels without scanning", {}, async (page) => {
  await page.locator("#scan-path").fill("C:\\mock\\folder");
  await clickTool(page, "open-current");
  await page.locator(".dlg-overlay").waitFor({ state: "visible" });
  assert.match(await page.locator(".dlg-overlay").textContent(), /mock\\folder/);
  await page.locator(".dlg-overlay button", { hasText: /Cancel|Abbrechen/ }).click();
  await page.waitForTimeout(300);
  assert.equal((await calls(page, "start_scan")).length, 0, "cancel must not scan");
});

await test("tools/scan-downloads starts scan of Downloads", {}, async (page) => {
  await clickTool(page, "scan-downloads");
  await page.waitForFunction(() =>
    (window.__mockCalls || []).some((c) => c.cmd === "start_scan"));
  const paths = (await callArgs(page, "start_scan")).map((a) => String(a.path || ""));
  assert.ok(paths.some((p) => p.includes("Downloads")), `paths=${paths}`, );
  await page.evaluate(() => window.__TAURI__.invoke("cancel_scan", {}));
});

await test("tools/scan-trash starts scan of trash path", {}, async (page) => {
  await clickTool(page, "scan-trash");
  await page.waitForFunction(() =>
    (window.__mockCalls || []).some((c) => c.cmd === "start_scan"));
  const paths = (await callArgs(page, "start_scan")).map((a) => String(a.path || ""));
  assert.ok(paths.some((p) => p.includes("Recycle") || p.toLowerCase().includes("trash")), `paths=${paths}`);
  await page.evaluate(() => window.__TAURI__.invoke("cancel_scan", {}));
});

await test("tools/find-files opens dialog and searches", {}, async (page) => {
  await clickTool(page, "find-files");
  await page.locator("#ff-name").waitFor({ state: "visible" });
  await page.locator("#ff-name").fill("*.txt");
  await page.locator("#ff-ok").click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator("#ff-name").count(), 0, "find dialog should close after Search");
});

await test("tools/empty-folders shows option dialog (cancel closes)", {}, async (page) => {
  await clickTool(page, "empty-folders");
  await page.locator("#ef-ok").waitFor({ state: "visible" });
  await page.locator("#ef-cancel").click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator("#ef-ok").count(), 0);
});

await test("tools/cleanup-downloads opens cleanup overlay", {}, async (page) => {
  await clickTool(page, "cleanup-downloads");
  await page.locator("#downloads-cleanup-overlay").waitFor({ state: "visible" });
});

await test("tools/smart-tools opens overlay and lists disks", {}, async (page) => {
  await clickTool(page, "smart-tools");
  await page.locator("#smart-overlay").waitFor({ state: "visible" });
  await page.waitForFunction(() =>
    (window.__mockCalls || []).some((c) => c.cmd === "list_disks"));
  await page.locator("#smart-close").click();
});

await test("tools/browser-tools opens overlay and lists browser data", {}, async (page) => {
  await page.locator("#btn-tools").click();
  await page.waitForSelector("#tools-menu.active");
  await page.locator('.tools-item[data-action="browser-tools"]').click();
  await page.locator("#browser-overlay").waitFor({ state: "visible" });
  await page.waitForFunction(() =>
    (window.__mockCalls || []).some((c) => c.cmd === "list_browser_data"));
});

await test("tools/apfs-snapshots gives macOS-only feedback on Windows", {}, async (page) => {
  await clickTool(page, "apfs-snapshots");
  const shown = await page.waitForFunction(() => {
    const overlay = document.getElementById("apfs-overlay");
    const toast = document.querySelector("#toast-container .toast-message");
    const t = (toast && toast.textContent) || "";
    const vis = (el) => !!el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
    return vis(overlay) || /macOS/i.test(t);
  }, null, { timeout: 5000 }).then(() => true).catch(() => false);
  assert.ok(shown, "expected APFS overlay or macOS-only toast");
});

await test("tools/duplicates opens the duplicate scanner UI", {}, async (page) => {
  await page.locator("#scan-path").fill("C:\\mock\\folder");
  await clickTool(page, "duplicates");
  const shown = await page.waitForFunction(() => {
    const o = document.getElementById("dup-progress-overlay");
    const p = document.getElementById("dup-results-panel");
    const vis = (el) => !!el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
    const toast = document.querySelector("#toast-container .toast-message");
    return vis(o) || vis(p) || !!toast;
  }, null, { timeout: 8000 }).then(() => true).catch(() => false);
  assert.ok(shown, "expected dup progress/results UI or an explanatory toast");
});

await test("tools/export-html downloads a report", {}, async (page) => {
  await openTools(page);
  const downloadPromise = page.waitForEvent("download", { timeout: 8000 });
  await page.locator('.tools-item[data-action="export-html"]').click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^diskraptor-report-.*\.html$/);
});

await test("tools/settings opens and closes preferences", {}, async (page) => {
  await clickTool(page, "settings");
  await page.locator("#settings-overlay").waitFor({ state: "visible" });
  await page.locator("#settings-close").click();
  await page.waitForFunction(() => {
    const el = document.getElementById("settings-overlay");
    return !el || el.style.display === "none" || getComputedStyle(el).display === "none";
  });
});

await test("tools/reset-view returns to the welcome screen", {}, async (page) => {
  await clickTool(page, "reset-view");
  await page.waitForTimeout(400);
  const visible = await page.evaluate(() => {
    const w = document.getElementById("welcome-placeholder");
    return !!w && !w.classList.contains("hidden") && getComputedStyle(w).display !== "none";
  });
  assert.ok(visible, "welcome placeholder should be visible after reset-view");
});

await test("tools/clear-scan updates the status bar", {}, async (page) => {
  await clickTool(page, "clear-scan");
  await page.waitForFunction(() => {
    const sb = document.querySelector(".status-bar");
    return sb && /clear/i.test(sb.textContent || "");
  });
});

await test("tools/trash asks for confirmation (cancel does not empty)", {}, async (page) => {
  await clickTool(page, "trash");
  await page.locator(".dlg-overlay").waitFor({ state: "visible" });
  await page.locator(".dlg-overlay button", { hasText: /Cancel|Abbrechen/ }).click();
  await page.waitForTimeout(300);
  assert.equal((await calls(page, "empty_trash")).length, 0);
});

await test("tools/ram-optimize opens the memory optimizer", {}, async (page) => {
  await clickTool(page, "ram-optimize");
  await page.locator("#mem-overlay").waitFor({ state: "visible" });
  await page.waitForFunction(() =>
    (window.__mockCalls || []).some((c) => c.cmd === "get_memory_info"));
});

// ---- Other toolbar menus --------------------------------------------------

await test("drive menu lists drives and selection fills the path", {}, async (page) => {
  await page.locator("#btn-drive").click();
  await page.locator(".drive-item").first().waitFor({ state: "visible" });
  const count = await page.locator(".drive-item").count();
  assert.ok(count >= 2, `expected mock drives, got ${count}`);
  await page.locator(".drive-item").first().click();
  await page.waitForFunction(() =>
    (document.getElementById("scan-path") || {}).value === "C:\\");
});

await test("language menu switches UI language and persists it", {}, async (page) => {
  await page.locator("#btn-lang").click();
  await page.locator('.lang-item[data-lang="de"]').waitFor({ state: "visible" });
  await page.locator('.lang-item[data-lang="de"]').click();
  await page.waitForFunction(() =>
    (window.__mockCalls || []).some((c) =>
      c.cmd === "save_settings" && c.args && c.args.settings && c.args.settings.language === "de"));
  await page.waitForFunction(() => {
    const b = document.getElementById("btn-tools");
    return b && /Extras/.test(b.textContent || "");
  });
});

await test("favorites menu lists bookmarks and selection fills the path",
  { favorites: ["C:\\mock\\favfolder"] }, async (page) => {
    // The favorites dropdown opens when the path input receives focus
    // (the star button itself toggles the bookmark for the typed path).
    await page.locator("#scan-path").click();
    await page.locator(".fav-item").first().waitFor({ state: "visible" });
    await page.locator(".fav-item").first().click();
    await page.waitForFunction(() =>
      (document.getElementById("scan-path") || {}).value === "C:\\mock\\favfolder");
  });

await test("tools menu closes on Escape", {}, async (page) => {
  await openTools(page);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => {
    const m = document.getElementById("tools-menu");
    return m && !m.classList.contains("active");
  });
});

// ---- Diagram + type filter buttons ----------------------------------------

await test("diagram-mode buttons switch mode and persist it", {}, async (page) => {
  for (const mode of ["treemap", "bar", "pie"]) {
    await page.locator(`.diagram-mode[data-mode="${mode}"]`).click();
    await page.waitForFunction((m) => {
      const b = document.querySelector(`.diagram-mode[data-mode="${m}"]`);
      return b && b.classList.contains("active");
    }, mode);
  }
  await page.waitForFunction(() =>
    (window.__mockCalls || []).some((c) =>
      c.cmd === "save_settings" && c.args && c.args.settings && c.args.settings.diagram_mode === "pie"));
});

await test("type-filter buttons move the active filter", {}, async (page) => {
  await page.locator('.type-filter[data-ext="pdf"]').click();
  await page.waitForFunction(() => {
    const b = document.querySelector('.type-filter[data-ext="pdf"]');
    return b && b.classList.contains("active");
  });
});

// ---- Galaxy mode button (lazy bundle loads from frontend-dist) -----------

await test("diagram-mode galaxy button opens the galaxy view", {}, async (page) => {
  await page.locator('.diagram-mode[data-mode="galaxy"]').click();
  const shown = await page.waitForFunction(() => {
    const g = document.getElementById("galaxy-view") || document.querySelector(".galaxy-view, #galaxy-container");
    return g && getComputedStyle(g).display !== "none";
  }, null, { timeout: 10000 }).then(() => true).catch(() => false);
  assert.ok(shown, "galaxy view container should become visible");
});

await browser.close();
console.log(`\n${passed} passed, ${failed} failed (extra-menus playwright).`);
process.exit(failed ? 1 : 0);
