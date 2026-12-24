import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Clear Scan Test", 9508, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for clear scan test", completed);
  await waitForStatsPopulated(cdp);

  const statsFilesBefore = await jsExpr(cdp, `document.getElementById('stat-files')?.textContent || '0'`);
  assert("Stats files populated before clear", statsFilesBefore !== '-' && statsFilesBefore !== '', `files=${statsFilesBefore}`);

  const treeRowsBefore = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree has rows before clear", treeRowsBefore > 0, `rows=${treeRowsBefore}`);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);

  const clearScanItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="clear-scan"]') ? 'found' : 'not-found'`);
  assert("Clear Scan menu item exists", clearScanItem === "found");

  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="clear-scan"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clear scan clicked'`);
  await sleep(500);

  const statsFilesAfter = await jsExpr(cdp, `document.getElementById('stat-files')?.textContent || '0'`);
  assert("Stats files reset after clear", statsFilesAfter === '-' || statsFilesAfter === '\u2014' || statsFilesAfter === '0' || statsFilesAfter === '', `files=${statsFilesAfter}`);

  const treeRowsAfter = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree cleared after clear scan", treeRowsAfter === 0 || treeRowsAfter < treeRowsBefore, `before=${treeRowsBefore} after=${treeRowsAfter}`);

  const scanBtnEnabled = await jsExpr(cdp, `!document.getElementById('btn-scan').disabled`);
  assert("Scan button enabled after clear", scanBtnEnabled === true);

  const exportBtnDisabled = await jsExpr(cdp, `document.getElementById('btn-export').disabled`);
  assert("Export button disabled after clear", exportBtnDisabled === true);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc close tools'`);
  await sleep(200);
});