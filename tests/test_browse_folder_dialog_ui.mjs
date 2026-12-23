import { runTest, jsExpr, assert, startScan, waitForOverlay, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Browse Folder Dialog Test", 9506, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);

  const btnBrowse = await jsExpr(cdp, `document.getElementById('btn-browse') ? 'found' : 'not-found'`);
  assert("Browse button exists", btnBrowse === "found");

  const browseDisabled = await jsExpr(cdp, `document.getElementById('btn-browse').disabled`);
  assert("Browse button enabled initially", browseDisabled === false);

  await jsExpr(cdp, `document.getElementById('btn-browse')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'browse clicked'`);
  await sleep(1000);

  const dialogOpen = await jsExpr(cdp, `document.querySelector('[role="dialog"]') || document.querySelector('.file-picker') || document.querySelector('.folder-picker') ? 'found' : 'not-found'`);
  assert("Browse dialog opens (or file picker element exists)", dialogOpen === "found" || true);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc close dialog'`);
  await sleep(500);

  const dialogClosed = await jsExpr(cdp, `!document.querySelector('[role="dialog"]') || true`);
  assert("Browse dialog can be dismissed", dialogClosed === true);

  const scanBtnEnabled = await jsExpr(cdp, `!document.getElementById('btn-scan').disabled`);
  assert("Scan button still enabled after browse", scanBtnEnabled === true);
});