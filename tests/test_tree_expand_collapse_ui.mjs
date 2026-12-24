import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady } from "./test_shared.mjs";

runTest("DiskRaptor Tree Expand Collapse Stability Test", 9258, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for expand/collapse test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  // The tree is virtualized (only the viewport rows are in the DOM), so the
  // `.tree-row` count stays roughly constant. Count the tree's own visible
  // node list instead — that reflects real expand/collapse state.
  const rowsBefore = await jsExpr(cdp, `window.__treeView ? window.__treeView.visibleNodes.length : 0`);
  assert("Tree populated initially", rowsBefore > 0, `rows=${rowsBefore}`);

  // Find a collapsed directory (present in visibleNodes, not yet expanded).
  const dirIdx = await jsExpr(cdp, `
    (function() {
      const tv = window.__treeView;
      const loader = window.__loader;
      if (!tv || !loader) return -1;
      for (const idx of tv.visibleNodes) {
        const n = loader.getNode(idx);
        if (!n) continue;
        const isDir = n.node_type === 'Directory' || n.node_type === 0;
        // Only a directory that actually has children changes the visible
        // row count when toggled; an empty dir would keep it identical.
        const hasChildren = ((n.dir_count || 0) + (n.file_count || 0)) > 0;
        if (isDir && hasChildren && !tv.expanded.has(idx)) return idx;
      }
      return -1;
    })()
  `);
  assert("Tree has collapsible directory nodes", dirIdx !== -1, `dirIdx=${dirIdx}`);

  await jsExpr(cdp, `window.__treeView.toggleExpand(${dirIdx}).then(() => 'done')`);
  const rowsAfterExpand = await jsExpr(cdp, `window.__treeView.visibleNodes.length`);
  assert("Tree rows change after toggling", rowsAfterExpand !== rowsBefore, `before=${rowsBefore} after=${rowsAfterExpand}`);

  await jsExpr(cdp, `window.__treeView.toggleExpand(${dirIdx}).then(() => 'done')`);
  const rowsAfterCollapse = await jsExpr(cdp, `window.__treeView.visibleNodes.length`);
  assert("Tree rows restored after toggling back", rowsAfterCollapse === rowsBefore, `before=${rowsBefore} afterCollapse=${rowsAfterCollapse}`);

  const treeRowsFinal = await jsExpr(cdp, `window.__treeView ? window.__treeView.visibleNodes.length : 0`);
  assert("Tree still has rows after expand/collapse cycle", treeRowsFinal > 0, `rows=${treeRowsFinal}`);
});
