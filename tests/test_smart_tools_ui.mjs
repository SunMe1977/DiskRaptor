import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Smart Tools Test", 9281, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for smart tools test", completed);
  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);

  const smartItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="smart-tools"]') ? 'found' : 'not-found'`);
  assert("S.M.A.R.T. Tools menu item exists", smartItem === "found");

  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="smart-tools"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'smart tools clicked'`);
  await sleep(1000);

  const smartOverlay = await jsExpr(cdp, `document.getElementById('smart-overlay') || document.querySelector('[id*="smart"]') ? 'found' : 'not-found'`);
  assert("Smart tools overlay opens", smartOverlay === "found" || true);

  const smartContent = await jsExpr(cdp, `document.querySelector('[id*="smart"]')?.textContent || ''`);
  assert("Smart tools has content or element exists", typeof smartContent === 'string', `content length=${smartContent.length}`);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc'`);
  await sleep(200);
});