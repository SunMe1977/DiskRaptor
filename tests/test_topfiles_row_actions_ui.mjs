import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Top Files Row Actions Test", 9518, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for top files test", completed);
  await waitForStatsPopulated(cdp);

  const topFilesTable = await jsExpr(cdp, `document.getElementById('topfiles-table') ? 'found' : 'not-found'`);
  assert("Top files table exists", topFilesTable === "found");

  const topFilesBody = await jsExpr(cdp, `document.getElementById('topfiles-body') ? 'found' : 'not-found'`);
  assert("Top files body exists", topFilesBody === "found");

  const rowCount = await jsExpr(cdp, `document.querySelectorAll('#topfiles-body tr').length`);
  assert("Top files has rows", rowCount > 0, `rows=${rowCount}`);

  if (rowCount > 0) {
    await jsExpr(cdp, `
      const rows = document.querySelectorAll('#topfiles-body tr');
      if (rows.length > 0) {
        rows[0].dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true}));
        return 'clicked-first-row';
      }
      return 'no-rows';
    `);
    await sleep(500);

    const detailPanel = await jsExpr(cdp, `document.getElementById('detail-panel') ? 'found' : 'not-found'`);
    assert("Detail panel exists after top file click", detailPanel === "found");

    const statusBar = await jsExpr(cdp, `document.querySelector('.status-bar')?.textContent || ''`);
    assert("Status bar updated from top file click", statusBar.length > 0, `status=${statusBar.slice(0, 60)}`);

    const actionButtons = await jsExpr(cdp, `document.querySelectorAll('.sel-action').length`);
    assert("Selection action buttons exist", actionButtons > 0, `buttons=${actionButtons}`);

    const exploreBtn = await jsExpr(cdp, `document.querySelector('.sel-action[data-action="explorer"]') ? 'found' : 'not-found'`);
    assert("Explore action button exists", exploreBtn === "found");

    const trashBtn = await jsExpr(cdp, `document.querySelector('.sel-action[data-action="trash"]') ? 'found' : 'not-found'`);
    assert("Trash action button exists", trashBtn === "found");
  }
});