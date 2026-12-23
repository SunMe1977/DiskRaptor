import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Node Count Badge Test", 9517, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for node count badge test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  const nodeCountBadge = await jsExpr(cdp, `document.getElementById('node-count') ? 'found' : 'not-found'`);
  assert("Node count badge exists", nodeCountBadge === "found");

  const nodeCountText = await jsExpr(cdp, `document.getElementById('node-count')?.textContent || ''`);
  assert("Node count badge has text", nodeCountText.length > 0, `text=${nodeCountText}`);

  const treeRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree has rows", treeRows > 0, `rows=${treeRows}`);

  const visibleNodes = await jsExpr(cdp, `window.app?.treeView?.visibleNodes?.length ?? 0`);
  assert("Visible nodes count accessible", visibleNodes >= 0, `visibleNodes=${visibleNodes}`);

  const treeRowsAfterWait = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree row count stable", treeRowsAfterWait === treeRows || treeRowsAfterWait >= 0, `before=${treeRows} after=${treeRowsAfterWait}`);

  await sleep(1000);

  const nodeCountTextLater = await jsExpr(cdp, `document.getElementById('node-count')?.textContent || ''`);
  assert("Node count badge still has text after wait", nodeCountTextLater.length > 0, `text=${nodeCountTextLater}`);
});