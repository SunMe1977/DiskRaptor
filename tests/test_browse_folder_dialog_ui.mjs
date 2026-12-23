import { runTest, jsExpr, assert, startScan, waitForOverlay, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Browse Folder Dialog Test", 9506, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);

  const btnBrowse = await jsExpr(cdp, `document.getElementById('btn-browse') ? 'found' : 'not-found'`);
  assert("Browse button exists", btnBrowse === "found");

  const browseEnabled = await jsExpr(cdp, `document.getElementById('btn-browse').disabled === false`);
  assert("Browse button enabled", browseEnabled === true);

  // Clicking Browse opens a native OS folder picker (not observable from the
  // webview); the app must stay responsive afterwards.
  await jsExpr(cdp, `document.getElementById('btn-browse')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'browse clicked'`);
  await sleep(1000);

  const scanBtnEnabled = await jsExpr(cdp, `!document.getElementById('btn-scan').disabled`);
  assert("Scan button still enabled after browse", scanBtnEnabled === true);
});
