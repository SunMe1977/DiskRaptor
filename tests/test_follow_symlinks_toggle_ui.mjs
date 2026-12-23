import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Follow Symlinks Toggle Test", 9513, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for follow symlinks test", completed);
  await waitForStatsPopulated(cdp);

  const chkFollow = await jsExpr(cdp, `document.querySelector('#chk-follow-symlinks input') ? 'found' : 'not-found'`);
  assert("Follow symlinks checkbox exists", chkFollow === "found");

  if (chkFollow === 'found') {
    const initialChecked = await jsExpr(cdp, `document.querySelector('#chk-follow-symlinks input').checked`);
    assert("Initial follow symlinks state captured", typeof initialChecked === 'boolean', `checked=${initialChecked}`);

    await jsExpr(cdp, `document.querySelector('#chk-follow-symlinks input').click(); 'checkbox clicked'`);
    await sleep(300);

    const afterClickChecked = await jsExpr(cdp, `document.querySelector('#chk-follow-symlinks input').checked`);
    assert("Follow symlinks checkbox toggles", afterClickChecked !== initialChecked, `before=${initialChecked} after=${afterClickChecked}`);

    await jsExpr(cdp, `document.querySelector('#chk-follow-symlinks input').click(); 'checkbox clicked back'`);
    await sleep(300);

    const afterSecondClickChecked = await jsExpr(cdp, `document.querySelector('#chk-follow-symlinks input').checked`);
    assert("Follow symlinks checkbox toggles back", afterSecondClickChecked === initialChecked, `before=${initialChecked} after2=${afterSecondClickChecked}`);
  }

  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed: secondCompleted } = await waitForScanComplete(cdp);
  assert("Scan completes after symlinks toggle", secondCompleted === true);
});