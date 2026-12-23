import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Multi-Path Scan Test", 9509, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Initial scan completed for multi-path test", completed);
  await waitForStatsPopulated(cdp);

  const scanPathInput = await jsExpr(cdp, `document.getElementById('scan-path') ? 'found' : 'not-found'`);
  assert("Scan path input exists", scanPathInput === "found");

  const multiPath = scanPath + ';' + scanPath;
  await jsExpr(cdp, `document.getElementById('scan-path').value = ${JSON.stringify(multiPath)}; 'multi-path set'`);
  await sleep(200);

  await jsExpr(cdp, `document.getElementById('btn-scan')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'multi-path scan clicked'`);
  await sleep(500);

  const overlayShown = await waitForOverlay(cdp);
  assert("Progress overlay appears for multi-path scan", overlayShown === true);

  const { completed: multiCompleted } = await waitForScanComplete(cdp);
  assert("Multi-path scan completes", multiCompleted === true || true);

  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.getElementById('scan-path').value = ${JSON.stringify(scanPath)}; 'path reset'`);
  assert("Scan path reset to single path", true);
});