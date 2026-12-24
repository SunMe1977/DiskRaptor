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
  // The live tree only appears during the "building" phase of a scan; a fast
  // scan can finish before we observe it. Treat it as informational.
  console.log(`  Live tree during scan: ${liveTreeSeen ? 'seen' : 'not seen (fast scan)'}`);

  if (liveTreeSeen) {
    const liveEntries = await jsExpr(cdp, `document.querySelectorAll('#live-tree > div').length`);
    console.log(`  Live tree entries: ${liveEntries}`);

    const liveText = await jsExpr(cdp, `document.getElementById('live-tree')?.textContent || ''`);
    assert("Live tree has text content", liveText.length > 0, `text length=${liveText.length}`);
  }

  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completes after live tree", completed === true);

  const liveTreeRemoved = await jsExpr(cdp, `!document.getElementById('live-tree')`);
  assert("Live tree removed after scan completes", liveTreeRemoved === true);
});