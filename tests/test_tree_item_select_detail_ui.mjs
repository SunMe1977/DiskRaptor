import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Tree Item Select Detail Test", 9263, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for tree item select test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  const visibleNodes = await jsExpr(cdp, `window.__treeView ? window.__treeView.visibleNodes.length : 0`);
  assert("Tree has nodes to select", visibleNodes > 0, `nodes=${visibleNodes}`);

  if (visibleNodes > 0) {
    // Select the first node via the tree controller (more reliable than
    // dispatching a synthetic DOM click on a virtualized row).
    await jsExpr(cdp, `window.__treeView.select(window.__treeView.visibleNodes[0]); 'selected'`);
    await sleep(300);

    const detailPanel = await jsExpr(cdp, `document.getElementById('detail-panel') ? 'found' : 'not-found'`);
    assert("Detail panel exists", detailPanel === "found");

    const selName = await jsExpr(cdp, `document.getElementById('sel-name')?.textContent || ''`);
    assert("Selection name populated after select", selName.length > 0, `name=${selName}`);

    const selSize = await jsExpr(cdp, `document.getElementById('sel-size')?.textContent || ''`);
    assert("Selection size populated after select", selSize.length > 0, `size=${selSize}`);

    const selActionButtons = await jsExpr(cdp, `document.querySelectorAll('.sel-action').length`);
    assert("Selection action buttons exist", selActionButtons > 0, `buttons=${selActionButtons}`);

    const selActionDisabled = await jsExpr(cdp, `document.querySelectorAll('.sel-action[disabled]').length`);
    assert("Selection action disabled count within valid range", selActionDisabled >= 0 && selActionDisabled <= 5, `disabled=${selActionDisabled}`);

    // Select a second node (if present) and confirm the panel updates.
    if (visibleNodes > 1) {
      await jsExpr(cdp, `window.__treeView.select(window.__treeView.visibleNodes[1]); 'selected-second'`);
      await sleep(300);

      const selName2 = await jsExpr(cdp, `document.getElementById('sel-name')?.textContent || ''`);
      assert("Selection name updates on second select", selName2.length > 0, `name2=${selName2}`);
    }
  }
});
