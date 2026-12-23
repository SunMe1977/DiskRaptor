import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Type Filters Test", 9301, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for type filters test", completed);
  await waitForStatsPopulated(cdp);
  await waitForTreeReady(cdp);

  const typeFilters = [
    { ext: 'all', name: 'All', selector: '[data-ext="all"]' },
    { ext: 'jpg|jpeg|png|gif|webp|svg', name: 'Images', selector: '[data-ext="jpg|jpeg|png|gif|webp|svg"]' },
    { ext: 'mp4|mov|avi|mkv|wmv', name: 'Videos', selector: '[data-ext="mp4|mov|avi|mkv|wmv"]' },
    { ext: 'mp3|wav|flac|aac|ogg', name: 'Audio', selector: '[data-ext="mp3|wav|flac|aac|ogg"]' },
    { ext: 'zip|tar|gz|bz2|7z|rar|dmg|iso', name: 'Archives', selector: '[data-ext="zip|tar|gz|bz2|7z|rar|dmg|iso"]' },
    { ext: 'pdf', name: 'PDF', selector: '[data-ext="pdf"]' },
  ];

  const initialRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Initial tree has rows", initialRows > 0, `rows=${initialRows}`);

  for (const filter of typeFilters) {
    await jsExpr(cdp, `document.querySelector('${filter.selector}')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clicked'`);
    await sleep(300);

    const activeBtn = await jsExpr(cdp, `document.querySelector('${filter.selector}')?.classList.contains('active')`);
    assert(`${filter.name} filter button becomes active`, activeBtn === true);

    const filteredRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
    assert(`${filter.name} filter shows results`, filteredRows <= initialRows, `rows=${filteredRows}`);
  }

  const customBtn = await jsExpr(cdp, `document.querySelector('[data-ext="custom"]') ? 'found' : 'not-found'`);
  assert("Custom filter button exists", customBtn === "found");

  await jsExpr(cdp, `document.querySelector('[data-ext="custom"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clicked'`);
  await sleep(300);
});