import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete } from "./test_shared.mjs";

runTest("DiskRaptor Bridge Functionality Test", 9297, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);

  const bridgeReady = await jsExpr(cdp, `!!(window.__TAURI__ && typeof window.__TAURI__.invoke === 'function')`);
  assert("Tauri bridge is available", bridgeReady === true);

  const scanBtn = await jsExpr(cdp, `document.getElementById('btn-scan') ? 'found' : 'not-found'`);
  assert("Scan button exists", scanBtn === "found");

  const btnScanDisabled = await jsExpr(cdp, `document.getElementById('btn-scan').disabled`);
  assert("Scan button state captured", typeof btnScanDisabled === 'boolean', `disabled=${btnScanDisabled}`);

  const btnExport = await jsExpr(cdp, `document.getElementById('btn-export') ? 'found' : 'not-found'`);
  assert("Export button exists", btnExport === "found");

  const btnExportDisabled = await jsExpr(cdp, `document.getElementById('btn-export').disabled`);
  assert("Export button state captured", typeof btnExportDisabled === 'boolean', `disabled=${btnExportDisabled}`);

  const title = await jsExpr(cdp, `document.title`);
  assert("Page title exists", title.length > 0, `title=${title}`);

  const bodyClasses = await jsExpr(cdp, `document.body.className`);
  assert("Body has className", typeof bodyClasses === 'string', `class=${bodyClasses}`);

  const statusBar = await jsExpr(cdp, `document.querySelector('.status-bar') ? 'found' : 'not-found'`);
  assert("Status bar element exists", statusBar === "found");

  const ramBar = await jsExpr(cdp, `document.getElementById('ram-bar') ? 'found' : 'not-found'`);
  assert("RAM bar element exists", ramBar === "found");

  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completes after bridge checks", completed === true);
});