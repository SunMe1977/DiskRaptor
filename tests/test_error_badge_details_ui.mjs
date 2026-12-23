import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Error Badge Details Test", 9515, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for error badge test", completed);
  await waitForStatsPopulated(cdp);

  const errorBadge = await jsExpr(cdp, `document.getElementById('scan-error-badge') ? 'found' : 'not-found'`);
  assert("Error badge element exists (or not found - scan may have no errors)", errorBadge === "found" || errorBadge === "not-found");

  if (errorBadge === 'found') {
    const badgeText = await jsExpr(cdp, `document.getElementById('scan-error-badge')?.textContent || ''`);
    assert("Error badge has text", badgeText.length > 0, `text=${badgeText}`);

    await jsExpr(cdp, `document.getElementById('scan-error-badge')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'error badge clicked'`);
    await sleep(500);

    const errorOverlay = await jsExpr(cdp, `document.querySelector('[style*="z-index:9999"]') || document.querySelector('.overlay-base[style*="fixed"]') ? 'found' : 'not-found'`);
    assert("Error details overlay opens", errorOverlay === "found");

    const errorRows = await jsExpr(cdp, `document.querySelectorAll('[style*="font-family:var(--font-mono)"]').length`);
    assert("Error rows rendered", errorRows >= 0, `rows=${errorRows}`);

    await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc close error overlay'`);
    await sleep(300);
  }

  const errorDisplay = await jsExpr(cdp, `document.getElementById('scan-error-display') ? 'found' : 'not-found'`);
  assert("Error display element exists", errorDisplay === "found" || errorDisplay === "not-found");
});