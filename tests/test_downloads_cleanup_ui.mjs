import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Downloads Cleanup Test", 9313, async (cdp, scanPath) => {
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

  const overlay = await jsExpr(cdp, `document.getElementById('downloads-cleanup-overlay') ? 'found' : 'not-found'`);
  assert("Downloads cleanup overlay opens", overlay === "found");

  const selectAll = await jsExpr(cdp, `document.querySelector('#downloads-cleanup-overlay .dlc-select-all') ? 'found' : 'not-found'`);
  assert("Select All button exists", selectAll === "found");

  const close = await jsExpr(cdp, `document.querySelector('#downloads-cleanup-overlay .dlc-close') ? 'found' : 'not-found'`);
  assert("Close button exists", close === "found");

  await jsExpr(cdp, `document.querySelector('#downloads-cleanup-overlay .dlc-close')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'close'`);
  await sleep(300);

  const closed = await jsExpr(cdp, `!document.getElementById('downloads-cleanup-overlay')`);
  assert("Cleanup overlay closes", closed === true);
});
