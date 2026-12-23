import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Duplicates Scanner Test", 9312, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for duplicates test", completed);
  await waitForStatsPopulated(cdp);

  // DupScanner is constructed at startup, so its overlays already exist.
  const progressOverlay = await jsExpr(cdp, `document.getElementById('dup-progress-overlay') ? 'found' : 'not-found'`);
  assert("Duplicates progress overlay exists", progressOverlay === "found");

  const resultsPanel = await jsExpr(cdp, `document.getElementById('dup-results-panel') ? 'found' : 'not-found'`);
  assert("Duplicates results panel exists", resultsPanel === "found");

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);

  const duplicatesItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="duplicates"]') ? 'found' : 'not-found'`);
  assert("Find Duplicates menu item exists", duplicatesItem === "found");

  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="duplicates"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'duplicates clicked'`);
  await sleep(300);

  // The click triggers btn-duplicates -> DupScanner.start(), which shows the
  // progress overlay. Cancel any in-flight scan before finishing.
  const cancelBtn = await jsExpr(cdp, `document.getElementById('dup-cancel-btn') ? 'found' : 'not-found'`);
  assert("Duplicates cancel button exists", cancelBtn === "found");

  await jsExpr(cdp, `window.__TAURI__.invoke('cancel_dup_scan', {}).catch(() => {}); 'cancelling'`);
  await sleep(300);
});
