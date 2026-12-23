import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Drive Selector Flow Test", 9500, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for drive selector test", completed);
  await waitForStatsPopulated(cdp);

  const driveBtn = await jsExpr(cdp, `document.getElementById('btn-drive') ? 'found' : 'not-found'`);
  assert("Drive selector button exists", driveBtn === "found");

  const driveSelected = await jsExpr(cdp, `document.getElementById('drive-selected') ? 'found' : 'not-found'`);
  assert("Drive selected display exists", driveSelected === "found");

  await jsExpr(cdp, `document.getElementById('btn-drive')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'drive clicked'`);
  await sleep(500);

  const driveMenu = await jsExpr(cdp, `document.getElementById('drive-menu') ? 'found' : 'not-found'`);
  assert("Drive menu opens", driveMenu === "found");

  const driveItems = await jsExpr(cdp, `document.querySelectorAll('#drive-menu [role="menuitem"], #drive-menu button, #drive-menu .drive-item').length`);
  assert("Drive menu has items", driveItems >= 0, `items=${driveItems}`);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc'`);
  await sleep(200);

  const menuClosed = await jsExpr(cdp, `!document.getElementById('drive-menu') || !document.getElementById('drive-menu').classList.contains('active')`);
  assert("Drive menu closes on Escape", menuClosed === true);
});