import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Welcome Quick Scan Test", 9261, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);

  const welcomePlaceholder = await jsExpr(cdp, `document.getElementById('welcome-placeholder') ? 'found' : 'not-found'`);
  assert("Welcome placeholder exists", welcomePlaceholder === "found");

  const quickScanBtn = await jsExpr(cdp, `document.getElementById('welcome-scan-btn') ? 'found' : 'not-found'`);
  assert("Welcome quick scan button exists", quickScanBtn === "found");

  await jsExpr(cdp, `document.getElementById('welcome-scan-btn')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'quick scan clicked'`);
  await sleep(500);

  const overlayShown = await waitForOverlay(cdp);
  assert("Progress overlay appears from welcome quick scan", overlayShown === true);

  const { completed } = await waitForScanComplete(cdp);
  assert("Welcome quick scan completes", completed === true);

  await waitForStatsPopulated(cdp);

  const welcomeHidden = await jsExpr(cdp, `document.getElementById('welcome-placeholder')?.style.display === 'none' || !document.getElementById('welcome-placeholder')`);
  assert("Welcome hidden after scan", welcomeHidden === true);
});