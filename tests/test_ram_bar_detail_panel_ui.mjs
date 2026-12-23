import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor RAM Bar Detail Panel Test", 9503, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for RAM bar test", completed);
  await waitForStatsPopulated(cdp);

  const ramBar = await jsExpr(cdp, `document.getElementById('ram-bar') ? 'found' : 'not-found'`);
  assert("RAM bar exists", ramBar === "found");

  const ramAppFill = await jsExpr(cdp, `document.getElementById('ram-app-fill') ? 'found' : 'not-found'`);
  assert("RAM app fill exists", ramAppFill === "found");

  const ramSysFill = await jsExpr(cdp, `document.getElementById('ram-sys-fill') ? 'found' : 'not-found'`);
  assert("RAM sys fill exists", ramSysFill === "found");

  const ramAppText = await jsExpr(cdp, `document.getElementById('ram-app-text') ? 'found' : 'not-found'`);
  assert("RAM app text exists", ramAppText === "found");

  const ramSysText = await jsExpr(cdp, `document.getElementById('ram-sys-text') ? 'found' : 'not-found'`);
  assert("RAM sys text exists", ramSysText === "found");

  await jsExpr(cdp, `document.getElementById('ram-bar')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'ram bar clicked'`);
  await sleep(500);

  const ramDetailPanel = await jsExpr(cdp, `document.getElementById('ram-detail-panel') ? 'found' : 'not-found'`);
  assert("RAM detail panel element exists", ramDetailPanel === "found");

  const ramDetailVisible = await jsExpr(cdp, `document.getElementById('ram-detail-panel')?.style.display === 'flex'`);
  assert("RAM detail panel visible after click", ramDetailVisible === true);

  const ramDetailApp = await jsExpr(cdp, `document.getElementById('ram-detail-app') ? 'found' : 'not-found'`);
  assert("RAM detail app value exists", ramDetailApp === "found");

  const ramDetailSysUsed = await jsExpr(cdp, `document.getElementById('ram-detail-sys-used') ? 'found' : 'not-found'`);
  assert("RAM detail sys used exists", ramDetailSysUsed === "found");

  const ramDetailSysFree = await jsExpr(cdp, `document.getElementById('ram-detail-sys-free') ? 'found' : 'not-found'`);
  assert("RAM detail sys free exists", ramDetailSysFree === "found");

  const ramDetailSysTotal = await jsExpr(cdp, `document.getElementById('ram-detail-sys-total') ? 'found' : 'not-found'`);
  assert("RAM detail sys total exists", ramDetailSysTotal === "found");

  const ramDetailClose = await jsExpr(cdp, `document.getElementById('btn-ram-detail-close') ? 'found' : 'not-found'`);
  assert("RAM detail close button exists", ramDetailClose === "found");

  await jsExpr(cdp, `document.getElementById('btn-ram-detail-close')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'ram detail close clicked'`);
  await sleep(300);

  const ramDetailHidden = await jsExpr(cdp, `document.getElementById('ram-detail-panel')?.style.display === 'none'`);
  assert("RAM detail panel hidden after close", ramDetailHidden === true);
});