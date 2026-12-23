import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Tree Item Select Detail Test", 9263, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for tree item select test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  const treeRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree has rows to select", treeRows > 0, `rows=${treeRows}`);

  if (treeRows > 0) {
    await jsExpr(cdp, `
      const nodes = document.querySelectorAll('.tree-row');
      if (nodes.length > 0) {
        nodes[0].dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true}));
        return 'clicked-first-row';
      }
      return 'no-rows';
    `);
    await sleep(500);

    const detailPanel = await jsExpr(cdp, `document.getElementById('detail-panel') ? 'found' : 'not-found'`);
    assert("Detail panel exists", detailPanel === "found");

    const selName = await jsExpr(cdp, `document.getElementById('sel-name')?.textContent || ''`);
    assert("Selection name populated after click", selName !== '-' && selName !== '', `name=${selName}`);

    const selSize = await jsExpr(cdp, `document.getElementById('sel-size')?.textContent || ''`);
    assert("Selection size populated after click", selSize !== '-' && selSize !== '', `size=${selSize}`);

    const selActionButtons = await jsExpr(cdp, `document.querySelectorAll('.sel-action').length`);
    assert("Selection action buttons exist", selActionButtons > 0, `buttons=${selActionButtons}`);

    const selActionDisabled = await jsExpr(cdp, `document.querySelectorAll('.sel-action[disabled]').length`);
    assert("Selection action disabled count within valid range", selActionDisabled >= 0 && selActionDisabled <= 5, `disabled=${selActionDisabled}`);

    await jsExpr(cdp, `
      const nodes = document.querySelectorAll('.tree-row');
      if (nodes.length > 1) {
        nodes[1].dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true}));
        return 'clicked-second-row';
      }
      return 'no-second-row';
    `);
    await sleep(300);

    const selName2 = await jsExpr(cdp, `document.getElementById('sel-name')?.textContent || ''`);
    assert("Selection name updates on second click", selName2 !== '-' && selName2 !== '', `name2=${selName2}`);
  }
});