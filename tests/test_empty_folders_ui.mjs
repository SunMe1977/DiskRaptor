import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Empty Folders Test", 9311, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for empty folders test", completed);
  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);

  const emptyFoldersItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="empty-folders"]') ? 'found' : 'not-found'`);
  assert("Empty Folders menu item exists", emptyFoldersItem === "found");

  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="empty-folders"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'empty folders clicked'`);
  await sleep(1000);

  // First step is a small option dialog ("also include 0-byte folders?").
  const optionOk = await jsExpr(cdp, `document.getElementById('ef-ok') ? 'found' : 'not-found'`);
  assert("Empty folders option dialog opens", optionOk === "found");

  // Cancel the option dialog — never mutate anything.
  await jsExpr(cdp, `document.getElementById('ef-cancel')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'cancel'`);
  await sleep(300);

  const optionClosed = await jsExpr(cdp, `!document.getElementById('ef-ok')`);
  assert("Empty folders option dialog closes", optionClosed === true);
});
