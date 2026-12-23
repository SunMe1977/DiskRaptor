import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Rescan Functionality Test", 9314, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Initial scan completed for rescan test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  const rescanBtn = await jsExpr(cdp, `document.getElementById('btn-rescan') ? 'found' : 'not-found'`);
  assert("Rescan button exists", rescanBtn === "found");

  const rescanDisabledBefore = await jsExpr(cdp, `document.getElementById('btn-rescan').disabled`);
  assert("Rescan button enabled after scan", rescanDisabledBefore === false);

  const initialFiles = await jsExpr(cdp, `document.getElementById('stat-files')?.textContent || '0'`);
  assert("Initial files stat captured", initialFiles !== '-' && initialFiles !== '', `files=${initialFiles}`);

  await jsExpr(cdp, `document.getElementById('btn-rescan')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'rescan clicked'`);
  await sleep(500);

  const overlayShown = await waitForOverlay(cdp);
  assert("Progress overlay appears on rescan", overlayShown === true);

  const { completed: rescanCompleted } = await waitForScanComplete(cdp);
  assert("Rescan completes", rescanCompleted === true);

  await waitForStatsPopulated(cdp);

  const rescanFiles = await jsExpr(cdp, `document.getElementById('stat-files')?.textContent || '0'`);
  assert("Rescan produces file stats", rescanFiles !== '-' && rescanFiles !== '', `files=${rescanFiles}`);

  const treeReady = await waitForTreeReady(cdp);
  assert("Tree ready after rescan", treeReady === true);

  const rescanDisabledAfter = await jsExpr(cdp, `document.getElementById('btn-rescan').disabled`);
  assert("Rescan button enabled after rescan", rescanDisabledAfter === false);
});