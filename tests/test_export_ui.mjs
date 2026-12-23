import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Export Test", 9209, async (cdp, scanPath) => {
  // Export is gated on a completed scan, so it starts disabled.
  const exportBtn = await jsExpr(cdp, `document.getElementById('btn-export') ? 'found' : 'not-found'`);
  assert("Export button exists", exportBtn === "found");

  const disabledBefore = await jsExpr(cdp, `document.getElementById('btn-export').disabled === true`);
  assert("Export button disabled before scan", disabledBefore === true);

  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for export test", completed);
  await waitForStatsPopulated(cdp);

  const disabledAfter = await jsExpr(cdp, `document.getElementById('btn-export').disabled === false`);
  assert("Export button enabled after scan", disabledAfter === true);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);

  const exportHtmlItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="export-html"]') ? 'found' : 'not-found'`);
  assert("Export HTML menu item exists", exportHtmlItem === "found");
});
