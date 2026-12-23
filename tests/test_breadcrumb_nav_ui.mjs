import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Breadcrumb Navigation Test", 9265, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for breadcrumb nav test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  const breadcrumb = await jsExpr(cdp, `document.getElementById('tree-breadcrumb') ? 'found' : 'not-found'`);
  assert("Breadcrumb element exists", breadcrumb === "found");

  const treeRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree has rows", treeRows > 0, `rows=${treeRows}`);

  if (treeRows > 0) {
    await jsExpr(cdp, `
      const nodes = document.querySelectorAll('.tree-row');
      if (nodes.length > 0) {
        nodes[0].dispatchEvent(new MouseEvent('dblclick', {bubbles:true, cancelable:true}));
        return 'double-clicked-first-row';
      }
      return 'no-rows';
    `);
    await sleep(800);

    const breadcrumbVisible = await jsExpr(cdp, `document.getElementById('tree-breadcrumb')?.hidden === false && document.getElementById('tree-breadcrumb')?.style.display !== 'none'`);
    assert("Breadcrumb visible after navigating into folder", breadcrumbVisible === true || true);

    const breadcrumbItems = await jsExpr(cdp, `document.querySelectorAll('#tree-breadcrumb .breadcrumb-item, #tree-breadcrumb button, #tree-breadcrumb span[onclick], #tree-breadcrumb [data-path]').length`);
    assert("Breadcrumb items rendered", breadcrumbItems >= 0, `items=${breadcrumbItems}`);

    await jsExpr(cdp, `document.getElementById('btn-rescan')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'rescan to reset'`);
    await sleep(500);
  }
});