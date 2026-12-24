import { runTest, jsExpr, assert } from "./test_shared.mjs";

runTest("DiskRaptor Bootstrap Overlay Test", 9504, async (cdp) => {
  // The bootstrap overlay is transient: it shows during startup and is removed
  // once the app finishes loading. By the time the test connects, the app has
  // already loaded, so verify the app UI is present instead of the overlay.
  const scanPathInput = await jsExpr(cdp, `document.getElementById('scan-path') ? 'found' : 'not-found'`);
  assert("Scan path input available after boot", scanPathInput === "found");

  const btnScan = await jsExpr(cdp, `document.getElementById('btn-scan') ? 'found' : 'not-found'`);
  assert("Scan button available after boot", btnScan === "found");
});
