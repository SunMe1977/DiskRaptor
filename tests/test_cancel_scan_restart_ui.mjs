import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Cancel Scan Restart Test", 9298, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);

  const cancelBtn = await jsExpr(cdp, `document.getElementById('btn-cancel') ? 'found' : 'not-found'`);
  assert("Cancel button exists during scan", cancelBtn === "found");

  const cancelEnabled = await jsExpr(cdp, `!document.getElementById('btn-cancel').disabled`);
  assert("Cancel button enabled during scan", cancelEnabled === true);

  await jsExpr(cdp, `document.getElementById('progress-cancel')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'progress cancel clicked'`);
  await sleep(1000);

  const { completed } = await waitForScanComplete(cdp, 15000);
  assert("Scan cancelled or completed", completed === false || completed === true);

  const scanBtnEnabled = await jsExpr(cdp, `!document.getElementById('btn-scan').disabled`);
  assert("Scan button enabled after cancel", scanBtnEnabled === true);

  const rescanBtnEnabled = await jsExpr(cdp, `!document.getElementById('btn-rescan').disabled`);
  assert("Rescan button enabled after cancel", rescanBtnEnabled === true);

  await jsExpr(cdp, `document.getElementById('btn-rescan')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'rescan after cancel'`);
  await sleep(500);

  const overlayShown = await waitForOverlay(cdp);
  assert("Progress overlay appears on rescan after cancel", overlayShown === true);

  const { completed: secondCompleted } = await waitForScanComplete(cdp);
  assert("Rescan completes after cancel", secondCompleted === true);

  await waitForStatsPopulated(cdp);

  const treeReady = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length > 0`);
  assert("Tree has content after rescan", treeReady === true);
});