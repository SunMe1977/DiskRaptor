import { runTest, jsExpr, assert, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Browse Folder Dialog Test", 9506, async (cdp) => {
  const btnBrowse = await jsExpr(cdp, `document.getElementById('btn-browse') ? 'found' : 'not-found'`);
  assert("Browse button exists", btnBrowse === "found");

  const browseEnabled = await jsExpr(cdp, `document.getElementById('btn-browse').disabled === false`);
  assert("Browse button enabled", browseEnabled === true);

  // Clicking Browse opens a native OS folder picker (not observable from the
  // webview); the app must stay responsive afterwards.
  await jsExpr(cdp, `document.getElementById('btn-browse')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'browse clicked'`);
  await sleep(1000);

  const scanBtn = await jsExpr(cdp, `document.getElementById('btn-scan') ? 'found' : 'not-found'`);
  assert("App still responsive after browse", scanBtn === "found");
});
