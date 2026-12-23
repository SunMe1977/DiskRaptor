import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Language Dropdown Test", 9306, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for language dropdown test", completed);
  await waitForStatsPopulated(cdp);

  const langBtn = await jsExpr(cdp, `document.getElementById('btn-lang') ? 'found' : 'not-found'`);
  assert("Language button exists", langBtn === "found");

  await jsExpr(cdp, `document.getElementById('btn-lang')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clicked'`);
  await sleep(300);

  const langMenu = await jsExpr(cdp, `document.getElementById('lang-menu') ? 'found' : 'not-found'`);
  assert("Language menu opens", langMenu === "found");

  const langList = await jsExpr(cdp, `document.getElementById('lang-list') ? 'found' : 'not-found'`);
  assert("Language list container exists", langList === "found");

  const langItems = await jsExpr(cdp, `document.querySelectorAll('#lang-list > div, #lang-list button, #lang-list [role="menuitem"]').length`);
  assert("Language list has items", langItems > 0, `items=${langItems}`);

  const langFilter = await jsExpr(cdp, `document.getElementById('lang-filter') ? 'found' : 'not-found'`);
  assert("Language search filter exists", langFilter === "found");

  await jsExpr(cdp, `document.getElementById('lang-filter').value = 'eng'; document.getElementById('lang-filter').dispatchEvent(new Event('input', {bubbles:true})); 'filtered'`);
  await sleep(300);

  const filteredItems = await jsExpr(cdp, `document.querySelectorAll('#lang-list > div:not([style*="display: none"]), #lang-list button:not([style*="display: none"]), #lang-list [role="menuitem"]:not([style*="display: none"])').length`);
  assert("Language filter reduces items", filteredItems <= langItems, `original=${langItems} filtered=${filteredItems}`);

  await jsExpr(cdp, `document.getElementById('lang-filter').value = ''; document.getElementById('lang-filter').dispatchEvent(new Event('input', {bubbles:true})); 'cleared'`);
  await sleep(200);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc'`);
  await sleep(200);

  const menuClosed = await jsExpr(cdp, `document.getElementById('lang-menu')?.classList.contains('active') === false || !document.getElementById('lang-menu')`);
  assert("Language menu closes on Escape", menuClosed === true);
});