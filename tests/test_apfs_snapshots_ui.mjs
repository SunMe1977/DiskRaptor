import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated } from "./test_shared.mjs";

runTest("DiskRaptor APFS Snapshots Test", 9282, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for APFS snapshots test", completed);
  await waitForStatsPopulated(cdp);

  const apfsItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="apfs-snapshots"]') ? 'found' : 'not-found'`);
  assert("APFS & Purgeable menu item exists in DOM", apfsItem === "found");

  const isMac = await jsExpr(cdp, `/mac/i.test(navigator.platform || '') || /mac/i.test(navigator.userAgent || '')`);
  const visible = await jsExpr(cdp, `(function(){ const el = document.querySelector('.tools-item[data-action="apfs-snapshots"]'); return !!el && el.style.display !== 'none'; })()`);

  if (isMac === true) {
    assert("APFS item visible on macOS", visible === true);
  } else {
    assert("APFS item hidden on non-macOS", visible === false);
  }
});
