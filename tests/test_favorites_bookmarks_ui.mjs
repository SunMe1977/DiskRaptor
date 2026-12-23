import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Favorites Bookmarks Test", 9309, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for favorites test", completed);
  await waitForStatsPopulated(cdp);

  const favBtn = await jsExpr(cdp, `document.getElementById('btn-fav') ? 'found' : 'not-found'`);
  assert("Favorites button exists", favBtn === "found");

  const pathValue = await jsExpr(cdp, `document.getElementById('scan-path').value`);
  assert("Scan path has a value", !!pathValue && pathValue.length > 0, `path=${pathValue}`);

  // Clicking the star opens the save dialog (not a toggle).
  await jsExpr(cdp, `document.getElementById('btn-fav')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'fav clicked'`);
  await sleep(300);

  const editorInput = await jsExpr(cdp, `document.getElementById('fav-label') ? 'found' : 'not-found'`);
  assert("Favorite editor opens", editorInput === "found");

  const saveBtn = await jsExpr(cdp, `document.getElementById('fav-save') ? 'found' : 'not-found'`);
  assert("Favorite save button exists", saveBtn === "found");

  // Save the favorite and confirm the star fills + an item is listed.
  await jsExpr(cdp, `document.getElementById('fav-save')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'save'`);
  await sleep(500);

  const starFilled = await jsExpr(cdp, `document.getElementById('btn-fav').textContent`);
  assert("Favorite star fills after save", starFilled === '\u2605', `icon=${starFilled}`);

  const favItems = await jsExpr(cdp, `document.querySelectorAll('.fav-item').length`);
  assert("Favorite item added to list", favItems >= 1, `items=${favItems}`);

  // Clicking the star again removes the favorite.
  await jsExpr(cdp, `document.getElementById('btn-fav')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'remove fav'`);
  await sleep(500);

  const starEmpty = await jsExpr(cdp, `document.getElementById('btn-fav').textContent`);
  assert("Favorite star empties after remove", starEmpty === '\u2606', `icon=${starEmpty}`);

  const favItemsAfter = await jsExpr(cdp, `document.querySelectorAll('.fav-item').length`);
  assert("Favorite item removed from list", favItemsAfter === 0, `items=${favItemsAfter}`);
});
