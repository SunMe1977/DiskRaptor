import { runTest, jsExpr, assert } from "./test_shared.mjs";

runTest("DiskRaptor Browse Folder Dialog Test", 9506, async (cdp) => {
  const btnBrowse = await jsExpr(cdp, `document.getElementById('btn-browse') ? 'found' : 'not-found'`);
  assert("Browse button exists", btnBrowse === "found");

  const browseEnabled = await jsExpr(cdp, `document.getElementById('btn-browse').disabled === false`);
  assert("Browse button enabled", browseEnabled === true);
});
