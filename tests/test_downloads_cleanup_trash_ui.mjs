import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Downloads Cleanup Trash Test", 9294, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for downloads cleanup test", completed);
  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);

  const cleanupItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="cleanup-downloads"]') ? 'found' : 'not-found'`);
  assert("Downloads Cleanup menu item exists", cleanupItem === "found");

  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="cleanup-downloads"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'cleanup clicked'`);
  await sleep(1000);

  const cleanupOverlay = await jsExpr(cdp, `document.getElementById('downloads-cleanup-overlay') ? 'found' : 'not-found'`);
  assert("Downloads cleanup overlay opens", cleanupOverlay === "found");

  const selectAllBtn = await jsExpr(cdp, `document.querySelector('#downloads-cleanup-overlay .dlc-select-all') ? 'found' : 'not-found'`);
  assert("Select All button exists", selectAllBtn === "found");

  const cleanBtn = await jsExpr(cdp, `document.querySelector('#downloads-cleanup-overlay .dlc-clean') ? 'found' : 'not-found'`);
  assert("Move Selected to Trash button exists", cleanBtn === "found");

  await jsExpr(cdp, `document.querySelector('#downloads-cleanup-overlay .dlc-close')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'close'`);
  await sleep(300);

  const cleanupClosed = await jsExpr(cdp, `!document.getElementById('downloads-cleanup-overlay')`);
  assert("Cleanup overlay closes", cleanupClosed === true);
});
