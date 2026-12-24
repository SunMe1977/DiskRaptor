import { runTest, assert, sleep, BIN_PATH, TAURI_DEBUG_PATH, TAURI_RELEASE_PATH } from "./test_shared.mjs";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";

const isTauri = BIN_PATH === TAURI_DEBUG_PATH || BIN_PATH === TAURI_RELEASE_PATH;

runTest("DiskRaptor Downloads Cleanup Test", 9230, async (cdp) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "diskraptor-test-downloads-"));
  console.log(`  Temp dir: ${tmpDir}`);

  const testCategories = {
    installer: ["installer_package.dmg", "old_backup.tar.gz", "temp_cache.zip", "setup.exe"],
    temp: ["debug.log", "preview.tmp", "thumb.cache"],
    duplicate: ["document (2).zip", "photo (3).png"],
    old: ["old_report.txt"],
  };
  const OLD_DAYS = 70;
  const OLD_MS = OLD_DAYS * 24 * 60 * 60 * 1000;
  const oldTime = new Date(Date.now() - OLD_MS);
  const dirFile = "subfolder/extra_installer.pkg";

  fs.mkdirSync(path.join(tmpDir, "subfolder"));
  const allRelPaths = [];
  for (const [cat, files] of Object.entries(testCategories)) {
    for (const f of files) {
      const fp = path.join(tmpDir, f);
      fs.writeFileSync(fp, cat === "old" ? Buffer.alloc(2 * 1024 * 1024, "x") : "test content for " + f);
      if (cat === "old") fs.utimesSync(fp, oldTime, oldTime);
      allRelPaths.push(f);
    }
  }
  fs.writeFileSync(path.join(tmpDir, dirFile), "test content for " + dirFile);
  allRelPaths.push(dirFile);
  console.log(`  Created ${allRelPaths.length} test files`);

  // Test scan commands first (while files exist)
  console.log("\n  Testing scan commands...");
  const scanResult = await jsInvokeSafe(cdp, `window.__TAURI__.invoke('start_scan', ${JSON.stringify({path: tmpDir, follow_symlinks: false, timeout_secs: 30})})`);
  assert("start_scan returns status", scanResult && scanResult.status === "started", `${JSON.stringify(scanResult ?? null)}`);

  // Poll for the scan to finish instead of a fixed sleep: the scan is slower
  // on CI runners, so a fixed 5s sleep races it and a lost result crashes the
  // subsequent JSON.stringify(...).slice calls.
  let scanDone = false;
  for (let i = 0; i < 100; i++) {
    await sleep(200);
    const p = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('get_scan_progress', {})");
    if (p && p.phase === 3) { scanDone = true; break; }
  }
  const progress = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('get_scan_progress', {})");
  assert("get_scan_progress returns data", scanDone && progress && (progress.files_found > 0 || progress.phase === 3), `${JSON.stringify(progress ?? null).slice(0, 100)}`);
  console.log(`  Scan progress: ${JSON.stringify(progress ?? null).slice(0, 120)}`);

  const result = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('get_scan_result', {})");
  assert("get_scan_result returns stats", result && result.stats, `${JSON.stringify(result ?? null).slice(0, 100)}`);
  console.log(`  Scan result: ${JSON.stringify(result?.stats ?? null).slice(0, 150)}`);

  const stats = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('get_stats', {})");
  assert("get_stats returns data", stats && stats.total_files > 0, `files=${stats?.total_files}`);

  // Test system commands
  console.log("\n  Testing system commands...");
  const home = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('get_home_dir', {})");
  assert("get_home_dir", typeof home === 'string' && home.length > 0);

  const drives = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('list_drives', {})");
  assert("list_drives returns array", Array.isArray(drives));

  const mem = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('get_memory_info', {})");
  assert("get_memory_info", mem && mem.total > 0, `total=${mem && mem.total}`);

  // Test settings round-trip (save_settings takes a `settings` argument and
  // merges it into the existing file, so restore the original values after).
  console.log("\n  Testing settings...");
  const original = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('load_settings', {})");
  const testSettings = { theme: "dark", lang: "en" };
  const saved = await jsInvokeSafe(cdp, `window.__TAURI__.invoke('save_settings', ${JSON.stringify({ settings: testSettings })})`);
  assert("save_settings succeeds", saved === undefined || saved === null || saved.success !== false, `${JSON.stringify(saved)}`);
  const loaded = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('load_settings', {})");
  assert("save/load settings", loaded && loaded.theme === "dark", `${JSON.stringify(loaded ?? null).slice(0, 120)}`);
  const restore = {
    settings: {
      theme: original && original.theme,
      lang: original && original.lang,
    },
  };
  await jsInvokeSafe(cdp, `window.__TAURI__.invoke('save_settings', ${JSON.stringify(restore)})`);

// Test file ops commands (no-op, just check no throw)
   console.log("\n  Testing file ops commands...");
   await jsInvokeSafe(cdp, `window.__TAURI__.invoke('open_explorer', {path: ${JSON.stringify(tmpDir)}})`).catch(() => {});
   await jsInvokeSafe(cdp, `window.__TAURI__.invoke('open_terminal', {path: ${JSON.stringify(tmpDir)}})`).catch(() => {});

  // Test delete_path (move to trash) via IPC
  console.log("\n  Testing delete_path...");
  let ok = 0, fail = 0;
  for (const relPath of allRelPaths) {
    const fullPath = path.join(tmpDir, relPath);
    try {
      const delRes = await jsInvokeSafe(cdp, `window.__TAURI__.invoke('delete_path', ${JSON.stringify({path: fullPath})})`);
      if (delRes && delRes.success === false) { fail++; }
      else { ok++; }
    } catch (e) { fail++; console.warn("  delete_path error:", fullPath, e.message?.slice(0, 100)); }
  }
  assert("delete_path moves files to trash", ok > 0, `ok=${ok} fail=${fail}/${allRelPaths.length}`);

  let removed = 0;
  for (const relPath of allRelPaths) {
    if (!fs.existsSync(path.join(tmpDir, relPath))) removed++;
  }
  assert("Files removed from original location", removed > 0, `removed=${removed}/${allRelPaths.length}`);
  if (removed < allRelPaths.length) {
    const remaining = allRelPaths.filter(r => fs.existsSync(path.join(tmpDir, r)));
    console.log(`  Remaining: ${remaining.join(", ")}`);
  }

  // Test list_trash
  console.log("\n  Testing list_trash...");
  try {
    const trash = await jsInvokeSafe(cdp, "window.__TAURI__.invoke('list_trash', {})");
    console.log(`  Trash: ${JSON.stringify(trash).slice(0, 200)}`);
    assert("list_trash returns array", Array.isArray(trash));
  } catch (e) {
    console.log(`  list_trash error: ${e.message}`);
  }

  // Clean up
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(`\n  Temp dir cleaned: ${tmpDir}`);
});

// Helper: invoke via CDP or direct file for Tauri mode
async function jsInvokeSafe(cdp, expr) {
  if (isTauri) {
    // In Tauri mode, we inject JS via CDP but the result may not return
    // So just fire and forget
    const r = await cdp.send("Runtime.evaluate", {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
    });
    return r?.result?.result?.value;
  } else {
    // Qt mode: use standard jsInvoke
    const mod = await import("./test_shared.mjs");
    return mod.jsInvoke(cdp, expr);
  }
}
