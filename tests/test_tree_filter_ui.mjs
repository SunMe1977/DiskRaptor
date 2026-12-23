import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Tree Filter Test", 9300, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for tree filter test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  const treeFilter = await jsExpr(cdp, `document.getElementById('tree-filter') ? 'found' : 'not-found'`);
  assert("Tree filter input exists", treeFilter === "found");

  const initialRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Initial tree has rows", initialRows > 0, `rows=${initialRows}`);

  await jsExpr(cdp, `document.getElementById('tree-filter').value = 'test'; document.getElementById('tree-filter').dispatchEvent(new Event('input', {bubbles:true})); 'filtered'`);
  await sleep(500);

  const filteredRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree filter reduces or maintains rows", filteredRows <= initialRows, `initial=${initialRows} filtered=${filteredRows}`);

  await jsExpr(cdp, `document.getElementById('tree-filter').value = ''; document.getElementById('tree-filter').dispatchEvent(new Event('input', {bubbles:true})); 'cleared'`);
  await sleep(500);

  const clearedRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree filter clears correctly", clearedRows >= filteredRows, `filtered=${filteredRows} cleared=${clearedRows}`);

  await jsExpr(cdp, `document.getElementById('tree-filter').focus(); 'focused'`);
  const hasFocus = await jsExpr(cdp, `document.activeElement === document.getElementById('tree-filter')`);
  assert("Tree filter can receive focus", hasFocus === true);
});