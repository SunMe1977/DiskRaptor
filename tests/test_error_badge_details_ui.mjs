import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Error Badge Details Test", 9515, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for error badge test", completed);
  await waitForStatsPopulated(cdp);

  // The badge only appears when the scan recorded errors; a clean scan
  // legitimately has none.
  const errorBadge = await jsExpr(cdp, `document.getElementById('scan-error-badge') ? 'found' : 'not-found'`);
  console.log(`  Scan error badge: ${errorBadge}`);

  if (errorBadge === 'found') {
    const badgeText = await jsExpr(cdp, `document.getElementById('scan-error-badge')?.textContent || ''`);
    assert("Error badge has text", badgeText.length > 0, `text=${badgeText}`);

    await jsExpr(cdp, `document.getElementById('scan-error-badge')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'error badge clicked'`);
    await sleep(500);

    const errorOverlay = await jsExpr(cdp, `document.querySelector('[style*="z-index:9999"]') ? 'found' : 'not-found'`);
    assert("Error details overlay opens", errorOverlay === "found");

    const errorRows = await jsExpr(cdp, `document.querySelectorAll('[style*="font-family:var(--font-mono)"]').length`);
    assert("Error rows rendered", errorRows > 0, `rows=${errorRows}`);

    await jsExpr(cdp, `document.querySelector('.sb-close')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'close error overlay'`);
    await sleep(300);
  } else {
    console.log("  No scan errors — error badge absent, skipping details check.");
  }

  const errorDisplay = await jsExpr(cdp, `document.getElementById('scan-error-display') ? 'found' : 'not-found'`);
  console.log(`  Scan error display element: ${errorDisplay}`);
});
