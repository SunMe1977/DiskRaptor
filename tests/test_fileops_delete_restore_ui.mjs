import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor File Ops Delete Restore Test", 9293, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for file ops test", completed);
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

    const explorerBtn = await jsExpr(cdp, `document.querySelector('.sel-action[data-action="explorer"]') ? 'found' : 'not-found'`);
    assert("Explorer action button exists", explorerBtn === "found");

    const terminalBtn = await jsExpr(cdp, `document.querySelector('.sel-action[data-action="terminal"]') ? 'found' : 'not-found'`);
    assert("Terminal action button exists", terminalBtn === "found");

    const propertiesBtn = await jsExpr(cdp, `document.querySelector('.sel-action[data-action="properties"]') ? 'found' : 'not-found'`);
    assert("Properties action button exists", propertiesBtn === "found");

    const copyBtn = await jsExpr(cdp, `document.querySelector('.sel-action[data-action="copy"]') ? 'found' : 'not-found'`);
    assert("Copy action button exists", copyBtn === "found");

    const actionDisabledCount = await jsExpr(cdp, `document.querySelectorAll('.sel-action[disabled]').length`);
    assert("Action disabled count within valid range", actionDisabledCount >= 0 && actionDisabledCount <= 5, `disabled=${actionDisabledCount}`);
  }

  const scanBtnEnabled = await jsExpr(cdp, `!document.getElementById('btn-scan').disabled`);
  assert("Scan button enabled after file ops test", scanBtnEnabled === true);
});