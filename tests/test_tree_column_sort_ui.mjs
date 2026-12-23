import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Tree Column Sort Test", 9264, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for tree column sort test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  const sortColumns = ['name', 'pct', 'size', 'files', 'dirs', 'date'];

  for (const col of sortColumns) {
    const colHeader = await jsExpr(cdp, `document.querySelector('.tree-col-sort[data-col="${col}"]') ? 'found' : 'not-found'`);
    assert(`Tree column header ${col} exists`, colHeader === "found");

    await jsExpr(cdp, `document.querySelector('.tree-col-sort[data-col="${col}"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'sort ${col} clicked'`);
    await sleep(300);

    const sortArrow = await jsExpr(cdp, `document.querySelector('.tree-col-sort[data-col="${col}"] .sort-arrow') ? 'found' : 'not-found'`);
    assert(`Sort arrow exists for column ${col}`, sortArrow === "found");
  }

  const firstRowsBefore = await jsExpr(cdp, `
    Array.from(document.querySelectorAll('.tree-row')).slice(0, 3).map(r => r.textContent?.trim().substring(0, 30) || '')
  `);
  assert("First rows captured before sort", Array.isArray(firstRowsBefore) && firstRowsBefore.length > 0, `rows=${JSON.stringify(firstRowsBefore)}`);

  await jsExpr(cdp, `document.querySelector('.tree-col-sort[data-col="size"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'sort size clicked'`);
  await sleep(500);

  const firstRowsAfter = await jsExpr(cdp, `
    Array.from(document.querySelectorAll('.tree-row')).slice(0, 3).map(r => r.textContent?.trim().substring(0, 30) || '')
  `);
  assert("First rows captured after sort", Array.isArray(firstRowsAfter) && firstRowsAfter.length > 0, `rows=${JSON.stringify(firstRowsAfter)}`);
});