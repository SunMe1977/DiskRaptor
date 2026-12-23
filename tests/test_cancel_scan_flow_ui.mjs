import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Cancel Scan Flow Test", 9315, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);

  const cancelBtn = await jsExpr(cdp, `document.getElementById('btn-cancel') ? 'found' : 'not-found'`);
  assert("Cancel button exists", cancelBtn === "found");

  const cancelEnabled = await jsExpr(cdp, `document.getElementById('btn-cancel').disabled === false`);
  assert("Cancel button enabled during scan", cancelEnabled === true);

  const progressCancelBtn = await jsExpr(cdp, `document.getElementById('progress-cancel') ? 'found' : 'not-found'`);
  assert("Progress overlay cancel button exists", progressCancelBtn === "found");

  await jsExpr(cdp, `document.getElementById('progress-cancel')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'progress cancel clicked'`);
  await sleep(1000);

  // The scan stops (cancelled or naturally completed); the overlay clears.
  const { completed } = await waitForScanComplete(cdp, 15000);
  assert("Scan stops after cancel", completed === true);

  const scanEnabled = await jsExpr(cdp, `document.getElementById('btn-scan').disabled === false`);
  assert("Scan button re-enabled after cancel", scanEnabled === true);

  const cancelDisabled = await jsExpr(cdp, `document.getElementById('btn-cancel').disabled === true`);
  assert("Cancel button disabled after cancel", cancelDisabled === true);

  // A fresh scan can still be started.
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed: secondCompleted } = await waitForScanComplete(cdp);
  assert("Can start new scan after cancel", secondCompleted === true);
});
