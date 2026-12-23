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

  const hiddenInitially = await jsExpr(cdp, `document.getElementById('tree-breadcrumb')?.hidden === true`);
  assert("Breadcrumb hidden initially (no selection)", hiddenInitially === true);

  const treeRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree has rows", treeRows > 0, `rows=${treeRows}`);

  // Selecting a row reveals its path breadcrumb.
  await jsExpr(cdp, `document.querySelector('.tree-row')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'click first row'`);
  await sleep(500);

  const visible = await jsExpr(cdp, `document.getElementById('tree-breadcrumb')?.hidden === false`);
  assert("Breadcrumb visible after selecting a row", visible === true);

  const crumbs = await jsExpr(cdp, `document.querySelectorAll('#tree-breadcrumb .crumb-seg').length`);
  assert("Breadcrumb shows path segments", crumbs > 0, `segments=${crumbs}`);
});
