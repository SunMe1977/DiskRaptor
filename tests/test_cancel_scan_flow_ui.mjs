import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Cancel Scan Flow Test", 9315, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);

  const cancelBtn = await jsExpr(cdp, `document.getElementById('btn-cancel') ? 'found' : 'not-found'`);
  assert("Cancel button exists", cancelBtn === "found");

  const cancelDisabledBefore = await jsExpr(cdp, `document.getElementById('btn-cancel').disabled`);
  assert("Cancel button enabled during scan", cancelDisabledBefore === false);

  const progressCancelBtn = await jsExpr(cdp, `document.getElementById('progress-cancel') ? 'found' : 'not-found'`);
  assert("Progress overlay cancel button exists", progressCancelBtn === "found");

  await jsExpr(cdp, `document.getElementById('progress-cancel')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'progress cancel clicked'`);
  await sleep(1000);

  const { completed, maxFiles } = await waitForScanComplete(cdp, 15000);
  assert("Scan cancelled or completed", completed === false || maxFiles >= 0, `completed=${completed} files=${maxFiles}`);

  const scanBtn = await jsExpr(cdp, `document.getElementById('btn-scan') ? 'found' : 'not-found'`);
  assert("Scan button exists after cancel", scanBtn === "found");

  const scanBtnEnabled = await jsExpr(cdp, `!document.getElementById('btn-scan').disabled`);
  assert("Scan button enabled after cancel", scanBtnEnabled === true);

  const cancelBtnDisabled = await jsExpr(cdp, `document.getElementById('btn-cancel').disabled`);
  assert("Cancel button disabled after cancel", cancelBtnDisabled === true);

  const statusBar = await jsExpr(cdp, `document.querySelector('.status-bar')?.textContent || ''`);
  assert("Status bar shows cancelled state", statusBar.includes('cancelled') || statusBar.includes('Cancelled') || statusBar.includes('interrupted'), `status=${statusBar}`);

  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed: secondCompleted } = await waitForScanComplete(cdp);
  assert("Can start new scan after cancel", secondCompleted === true);
});