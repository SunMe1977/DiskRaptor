import { runTest, jsExpr, jsInvoke, assert, sleep, waitFor } from "./test_shared.mjs";

// Regression test for "Scan Trash" (Papierkorb scannen). Covers the two bugs
// that made it fail:
//   1. get_trash_path returns a { success, data } envelope — the menu action
//      used to stuff the whole object into the path field, showing the literal
//      string "[object Object]" and scanning nothing.
//   2. On Windows the recycle-bin path must be a real filesystem directory
//      (C:\$Recycle.Bin\<SID>), not the virtual shell parsing name.
runTest("DiskRaptor Scan Trash (Papierkorb scannen)", 9290, async (cdp) => {
  // 1. get_trash_path must resolve to a real, non-empty filesystem path.
  const raw = await jsInvoke(cdp, "window.__TAURI__.invoke('get_trash_path', {})");
  const dir = (typeof raw === "string") ? raw : (raw && raw.data) || "";
  assert(
    "get_trash_path returns a non-empty path",
    typeof dir === "string" && dir.trim().length > 0,
    `raw=${JSON.stringify(raw)}`,
  );

  // Regression: Windows used to return the virtual shell parsing name
  // (::{645FF040-…}), which the scanner cannot walk.
  assert(
    "trash path is a physical path (not ::{...})",
    typeof dir === "string" && !dir.startsWith("::{"),
    `dir=${JSON.stringify(dir)}`,
  );

  if (!dir || !dir.trim()) {
    console.log("  no trash path available on this system — scan-flow assertions skipped");
    return;
  }

  // 2. Click the actual "Scan Trash" tool menu item.
  await jsExpr(cdp, `document.getElementById('btn-tools').click(); 'ok'`);
  await sleep(250);
  const clicked = await jsExpr(cdp, `(() => {
    const item = document.querySelector('.tools-item[data-action="scan-trash"]');
    if (!item) return 'missing';
    item.click();
    return 'clicked';
  })()`);
  assert("scan-trash menu item is clickable", clicked === "clicked", `result=${clicked}`);

  // 3. The path field must end up holding the real path — not "[object Object]".
  const pathOk = await waitFor(async () => {
    const v = await jsExpr(cdp, `document.getElementById('scan-path')?.value || ''`);
    return v === dir;
  }, { timeout: 5000, interval: 100, label: "scan-path set" });
  assert("scan-path holds the real trash path", pathOk === true, `expected=${JSON.stringify(dir)}`);

  // 4. A scan must have been triggered. An empty bin finishes almost instantly,
  //    so accept either "still scanning" or a status that has moved off the
  //    idle "Ready" text (which is locale-specific, so just require non-idle).
  const scanTriggered = await waitFor(async () => {
    const scanning = await jsExpr(cdp, `window.app?.state?.isScanning === true`);
    const status = await jsExpr(cdp, `document.querySelector('.status-bar')?.textContent || ''`);
    return scanning === true || (status.trim() !== "" && !/^Ready$/i.test(status.trim()));
  }, { timeout: 8000, interval: 100, label: "scan trigger" });
  assert("scan was triggered", scanTriggered === true);
});
