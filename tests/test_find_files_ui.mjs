import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Find Files Test", 9310, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for find files test", completed);
  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);

  const findFilesItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="find-files"]') ? 'found' : 'not-found'`);
  assert("Find Files menu item exists", findFilesItem === "found");

  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="find-files"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'find files clicked'`);
  await sleep(500);

  const nameInput = await jsExpr(cdp, `document.getElementById('ff-name') ? 'found' : 'not-found'`);
  assert("Find files dialog opens", nameInput === "found");

  const searchBtn = await jsExpr(cdp, `document.getElementById('ff-ok') ? 'found' : 'not-found'`);
  assert("Find files search button exists", searchBtn === "found");

  // Close the dialog without running a search.
  await jsExpr(cdp, `document.getElementById('ff-cancel')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'cancel'`);
  await sleep(300);

  const closed = await jsExpr(cdp, `!document.getElementById('ff-name')`);
  assert("Find files dialog closes", closed === true);
});
