import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Scan Path Enter Key Test", 9505, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed: firstCompleted } = await waitForScanComplete(cdp);
  assert("Initial scan completed", firstCompleted === true);

  const scanPathInput = await jsExpr(cdp, `document.getElementById('scan-path') ? 'found' : 'not-found'`);
  assert("Scan path input exists", scanPathInput === "found");

  const currentValue = await jsExpr(cdp, `document.getElementById('scan-path').value`);
  assert("Scan path has value", currentValue && currentValue.length > 0, `value=${currentValue}`);

  await jsExpr(cdp, `document.getElementById('scan-path').focus(); 'focus input'`);
  await sleep(200);

  await jsExpr(cdp, `document.getElementById('scan-path').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); 'enter key pressed'`);
  await sleep(500);

  const overlayShown = await jsExpr(cdp, `document.getElementById('progress-overlay')?.classList.contains('active')`);
  assert("Enter key triggers scan (overlay appears)", overlayShown === true);

  const { completed } = await waitForScanComplete(cdp);
  assert("Scan triggered by Enter key completes", completed === true);
});