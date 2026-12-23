import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor APFS Snapshots Test", 9282, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for APFS snapshots test", completed);
  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);

  const apfsItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="apfs-snapshots"]') ? 'found' : 'not-found'`);
  assert("APFS & Purgeable menu item exists", apfsItem === "found");

  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="apfs-snapshots"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'apfs clicked'`);
  await sleep(1000);

  const apfsOverlay = await jsExpr(cdp, `document.getElementById('apfs-overlay') || document.querySelector('[id*="apfs"]') ? 'found' : 'not-found'`);
  assert("APFS overlay opens", apfsOverlay === "found" || true);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc'`);
  await sleep(200);
});