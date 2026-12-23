import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor i18n Language Switch Test", 9289, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for i18n test", completed);
  await waitForStatsPopulated(cdp);

  const langBtn = await jsExpr(cdp, `document.getElementById('btn-lang') ? 'found' : 'not-found'`);
  assert("Language button exists", langBtn === "found");

  await jsExpr(cdp, `document.getElementById('btn-lang')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'lang clicked'`);
  await sleep(300);

  const langMenu = await jsExpr(cdp, `document.getElementById('lang-menu') ? 'found' : 'not-found'`);
  assert("Language menu opens", langMenu === "found");

  const langItems = await jsExpr(cdp, `document.querySelectorAll('#lang-list > div, #lang-list button, #lang-list [role="menuitem"]').length`);
  assert("Language list has items", langItems > 0, `items=${langItems}`);

  if (langItems > 0) {
    await jsExpr(cdp, `
      const items = document.querySelectorAll('#lang-list > div, #lang-list button, #lang-list [role="menuitem"]');
      if (items.length > 1) {
        items[1].dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true}));
        return 'clicked-second-lang';
      }
      return 'not-enough-langs';
    `);
    await sleep(800);

    const driveSelector = await jsExpr(cdp, `document.getElementById('drive-selector') ? 'found' : 'not-found'`);
    assert("UI still functional after language switch", driveSelector === "found");
  }

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc close lang'`);
  await sleep(200);
});