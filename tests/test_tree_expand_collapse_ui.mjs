import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady } from "./test_shared.mjs";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// Scans a controlled fixture rather than the default scan path: /tmp is a
// live, shared directory whose entries change during the scan, which can leave
// a directory's dir_count set while its child node is already gone by the time
// get_children runs (an empty toggle). A static fixture is deterministic.
function buildFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dr-tree-test-"));
  fs.mkdirSync(path.join(root, "subdir", "nested"), { recursive: true });
  fs.writeFileSync(path.join(root, "subdir", "a.txt"), "aaaa");
  fs.writeFileSync(path.join(root, "subdir", "b.txt"), "bbbb");
  fs.writeFileSync(path.join(root, "subdir", "nested", "c.txt"), "cccc");
  fs.writeFileSync(path.join(root, "top.txt"), "top");
  return root;
}

runTest("DiskRaptor Tree Expand Collapse Stability Test", 9258, async (cdp) => {
  const root = buildFixture();
  try {
    await startScan(cdp, root);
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

    // Find a collapsed directory with children (present in visibleNodes, not
    // yet expanded). Only a directory that actually has children changes the
    // visible row count when toggled.
    const dirIdx = await jsExpr(cdp, `
      (function() {
        const tv = window.__treeView;
        const loader = window.__loader;
        if (!tv || !loader) return -1;
        for (const idx of tv.visibleNodes) {
          const n = loader.getNode(idx);
          if (!n) continue;
          const isDir = n.node_type === 'Directory' || n.node_type === 0;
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
  } finally {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* best-effort */ }
  }
});
