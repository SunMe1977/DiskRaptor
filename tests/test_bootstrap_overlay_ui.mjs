import { runTest, jsExpr, assert, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Bootstrap Overlay Test", 9504, async (cdp, scanPath) => {
  const bootOverlay = await jsExpr(cdp, `document.getElementById('boot-overlay') ? 'found' : 'not-found'`);
  assert("Bootstrap overlay exists on load", bootOverlay === "found");

  let bootHidden = false;
  for (let i = 0; i < 40; i++) {
    const hidden = await jsExpr(cdp, `document.getElementById('boot-overlay')?.style.display === 'none' || !document.getElementById('boot-overlay')`);
    if (hidden === true) {
      bootHidden = true;
      break;
    }
    await sleep(250);
  }
  assert("Bootstrap overlay disappears after app loads", bootHidden === true);

  const scanPathInput = await jsExpr(cdp, `document.getElementById('scan-path') ? 'found' : 'not-found'`);
  assert("Scan path input available after boot overlay gone", scanPathInput === "found");

  const btnScan = await jsExpr(cdp, `document.getElementById('btn-scan') ? 'found' : 'not-found'`);
  assert("Scan button available after boot overlay gone", btnScan === "found");
});