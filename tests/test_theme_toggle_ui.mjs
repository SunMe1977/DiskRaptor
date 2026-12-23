import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Theme Toggle Test", 9305, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for theme toggle test", completed);
  await waitForStatsPopulated(cdp);

  const themeBtn = await jsExpr(cdp, `document.getElementById('btn-theme') ? 'found' : 'not-found'`);
  assert("Theme toggle button exists", themeBtn === "found");

  const initialTheme = await jsExpr(cdp, `document.body.classList.contains('light-theme')`);
  assert("Initial theme state captured", typeof initialTheme === 'boolean', `light-theme=${initialTheme}`);

  await jsExpr(cdp, `document.getElementById('btn-theme')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clicked'`);
  await sleep(300);

  const afterClickTheme = await jsExpr(cdp, `document.body.classList.contains('light-theme')`);
  assert("Theme toggle changes theme", afterClickTheme !== initialTheme, `initial=${initialTheme} after=${afterClickTheme}`);

  await jsExpr(cdp, `document.getElementById('btn-theme')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clicked again'`);
  await sleep(300);

  const afterSecondClickTheme = await jsExpr(cdp, `document.body.classList.contains('light-theme')`);
  assert("Theme toggle toggles back", afterSecondClickTheme === initialTheme, `initial=${initialTheme} after2=${afterSecondClickTheme}`);

  const ariaPressed = await jsExpr(cdp, `document.getElementById('btn-theme')?.getAttribute('aria-pressed')`);
  assert("Theme button has aria-pressed attribute", ariaPressed === 'true' || ariaPressed === 'false', `aria-pressed=${ariaPressed}`);

  const themeHint = await jsExpr(cdp, `document.getElementById('theme-hint') ? 'found' : 'not-found'`);
  assert("Theme hint in diagram panel exists", themeHint === "found");
});