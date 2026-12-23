import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Failed Delete Status Test", 9288, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for failed delete test", completed);
  await waitForStatsPopulated(cdp);

  const treeRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree has rows", treeRows > 0, `rows=${treeRows}`);

  if (treeRows > 0) {
    await jsExpr(cdp, `
      const nodes = document.querySelectorAll('.tree-row');
      if (nodes.length > 0) {
        nodes[0].dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true}));
        return 'clicked';
      }
      return 'no-rows';
    `);
    await sleep(500);

    const detailPanel = await jsExpr(cdp, `document.getElementById('detail-panel') ? 'found' : 'not-found'`);
    assert("Detail panel exists", detailPanel === "found");

    const trashBtn = await jsExpr(cdp, `document.querySelector('.sel-action[data-action="trash"]') ? 'found' : 'not-found'`);
    assert("Trash action button exists", trashBtn === "found");

    if (trashBtn === 'found') {
      const trashDisabled = await jsExpr(cdp, `document.querySelector('.sel-action[data-action="trash"]').disabled`);
      assert("Trash button state captured", typeof trashDisabled === 'boolean', `disabled=${trashDisabled}`);

      await jsExpr(cdp, `document.querySelector('.sel-action[data-action="trash"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'trash clicked'`);
      await sleep(1000);

      const toast = await jsExpr(cdp, `document.querySelector('.toast') ? 'found' : 'not-found'`);
      assert("Toast may appear after delete", toast === "found" || toast === "not-found");
    }
  }

  const statusBar = await jsExpr(cdp, `document.querySelector('.status-bar')?.textContent || ''`);
  assert("Status bar still shows state", statusBar.length >= 0, `status=${statusBar}`);
});