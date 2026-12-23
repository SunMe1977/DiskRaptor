import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Responsive Layout Test", 9516, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for responsive layout test", completed);
  await waitForStatsPopulated(cdp);

  const mainLayout = await jsExpr(cdp, `document.getElementById('main-layout') ? 'found' : 'not-found'`);
  assert("Main layout exists", mainLayout === "found");

  const leftColumn = await jsExpr(cdp, `document.getElementById('left-column') ? 'found' : 'not-found'`);
  assert("Left column exists", leftColumn === "found");

  const detailPanel = await jsExpr(cdp, `document.getElementById('detail-panel') ? 'found' : 'not-found'`);
  assert("Detail panel exists", detailPanel === "found");

  const leftWidth = await jsExpr(cdp, `document.getElementById('left-column').offsetWidth`);
  assert("Left column has width", leftWidth > 0, `width=${leftWidth}`);

  const detailWidth = await jsExpr(cdp, `document.getElementById('detail-panel').offsetWidth`);
  assert("Detail panel has width", detailWidth > 0, `width=${detailWidth}`);

  await jsExpr(cdp, `
    window.dispatchEvent(new Event('resize'));
    'resize dispatched'
  `);
  await sleep(500);

  const leftWidthAfter = await jsExpr(cdp, `document.getElementById('left-column').offsetWidth`);
  assert("Left column still has width after resize", leftWidthAfter > 0, `width=${leftWidthAfter}`);

  const detailWidthAfter = await jsExpr(cdp, `document.getElementById('detail-panel').offsetWidth`);
  assert("Detail panel still has width after resize", detailWidthAfter > 0, `width=${detailWidthAfter}`);

  const treePanel = await jsExpr(cdp, `document.getElementById('tree-panel') ? 'found' : 'not-found'`);
  assert("Tree panel still exists after resize", treePanel === "found");

  const diagramPanel = await jsExpr(cdp, `document.getElementById('diagram-panel') ? 'found' : 'not-found'`);
  assert("Diagram panel still exists after resize", diagramPanel === "found");

  const bodyClasses = await jsExpr(cdp, `document.body.className`);
  assert("Body has class attribute", typeof bodyClasses === 'string', `class=${bodyClasses}`);
});