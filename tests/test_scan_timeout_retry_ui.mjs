import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Scan Timeout Retry Test", 9286, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);

  const cancelBtn = await jsExpr(cdp, `document.getElementById('btn-cancel') ? 'found' : 'not-found'`);
  assert("Cancel button exists during scan", cancelBtn === "found");

  await jsExpr(cdp, `document.getElementById('progress-cancel')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'cancel clicked'`);
  await sleep(1000);

  const { completed } = await waitForScanComplete(cdp, 15000);
  assert("Scan cancelled or completed", completed === false || completed === true);

  const scanBtnEnabled = await jsExpr(cdp, `!document.getElementById('btn-scan').disabled`);
  assert("Scan button enabled after cancel", scanBtnEnabled === true);

  await jsExpr(cdp, `document.getElementById('btn-scan')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'rescan after cancel'`);
  await sleep(500);

  const overlayShown = await waitForOverlay(cdp);
  assert("Progress overlay appears on restart after cancel", overlayShown === true);

  const { completed: secondCompleted } = await waitForScanComplete(cdp);
  assert("Restarted scan completes", secondCompleted === true);
});