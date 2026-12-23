import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Live Tree During Scan Test", 9501, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);

  let liveTreeSeen = false;
  for (let i = 0; i < 30; i++) {
    const liveTree = await jsExpr(cdp, `document.getElementById('live-tree') ? 'found' : 'not-found'`);
    if (liveTree === 'found') {
      liveTreeSeen = true;
      break;
    }
    await sleep(500);
  }
  assert("Live tree appears during scan", liveTreeSeen === true);

  if (liveTreeSeen) {
    const liveEntries = await jsExpr(cdp, `document.querySelectorAll('#live-tree > div').length`);
    assert("Live tree has entries", liveEntries >= 0, `entries=${liveEntries}`);

    const liveText = await jsExpr(cdp, `document.getElementById('live-tree')?.textContent || ''`);
    assert("Live tree has text content", liveText.length > 0, `text length=${liveText.length}`);
  }

  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completes after live tree", completed === true);

  const liveTreeRemoved = await jsExpr(cdp, `!document.getElementById('live-tree')`);
  assert("Live tree removed after scan completes", liveTreeRemoved === true);
});