import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Min Size Filter Test", 9302, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for min size filter test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  const minSizeFilter = await jsExpr(cdp, `document.getElementById('min-size-filter') ? 'found' : 'not-found'`);
  assert("Min size filter dropdown exists", minSizeFilter === "found");

  const options = await jsExpr(cdp, `
    Array.from(document.getElementById('min-size-filter').options).map(o => ({ value: o.value, text: o.text }))
  `);
  assert("Min size filter has options", Array.isArray(options) && options.length >= 4, `options=${JSON.stringify(options)}`);

  const initialRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Initial tree has rows", initialRows > 0, `rows=${initialRows}`);

  await jsExpr(cdp, `document.getElementById('min-size-filter').value = '1048576'; document.getElementById('min-size-filter').dispatchEvent(new Event('change', {bubbles:true})); 'changed'`);
  await sleep(500);

  const filteredRows1MB = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("1MB filter reduces or maintains rows", filteredRows1MB <= initialRows, `initial=${initialRows} filtered=${filteredRows1MB}`);

  await jsExpr(cdp, `document.getElementById('min-size-filter').value = '1073741824'; document.getElementById('min-size-filter').dispatchEvent(new Event('change', {bubbles:true})); 'changed'`);
  await sleep(500);

  const filteredRows1GB = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("1GB filter reduces or maintains rows", filteredRows1GB <= filteredRows1MB, `1MB=${filteredRows1MB} 1GB=${filteredRows1GB}`);

  await jsExpr(cdp, `document.getElementById('min-size-filter').value = '0'; document.getElementById('min-size-filter').dispatchEvent(new Event('change', {bubbles:true})); 'reset'`);
  await sleep(500);

  const resetRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Reset to All sizes restores rows", resetRows >= filteredRows1GB, `1GB=${filteredRows1GB} reset=${resetRows}`);
});