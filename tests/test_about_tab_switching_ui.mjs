import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor About Tab Switching Test", 9262, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for about tab test", completed);
  await waitForStatsPopulated(cdp);

  const aboutBtn = await jsExpr(cdp, `document.getElementById('welcome-about-btn') ? 'found' : 'not-found'`);
  assert("Welcome about button exists", aboutBtn === "found");

  await jsExpr(cdp, `document.getElementById('welcome-about-btn')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'about clicked'`);
  await sleep(500);

  const aboutOverlay = await jsExpr(cdp, `document.getElementById('about-overlay') ? 'found' : 'not-found'`);
  assert("About overlay opens", aboutOverlay === "found");

  const aboutVisible = await jsExpr(cdp, `document.getElementById('about-overlay')?.classList.contains('active')`);
  assert("About overlay is visible", aboutVisible === true);

  const aboutTab = await jsExpr(cdp, `document.querySelector('.about-tab[data-tab="about"]') ? 'found' : 'not-found'`);
  assert("About tab exists", aboutTab === "found");

  const changelogTab = await jsExpr(cdp, `document.querySelector('.about-tab[data-tab="changelog"]') ? 'found' : 'not-found'`);
  assert("Changelog tab exists", changelogTab === "found");

  const creditsTab = await jsExpr(cdp, `document.querySelector('.about-tab[data-tab="credits"]') ? 'found' : 'not-found'`);
  assert("Credits tab exists", creditsTab === "found");

  await jsExpr(cdp, `document.querySelector('.about-tab[data-tab="changelog"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'changelog clicked'`);
  await sleep(300);

  const changelogContent = await jsExpr(cdp, `document.getElementById('about-tab-changelog')?.style.display !== 'none'`);
  assert("Changelog tab content visible", changelogContent === true);

  const aboutContent = await jsExpr(cdp, `document.getElementById('about-tab-about')?.style.display === 'none'`);
  assert("About tab content hidden when changelog active", aboutContent === true);

  await jsExpr(cdp, `document.querySelector('.about-tab[data-tab="credits"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'credits clicked'`);
  await sleep(300);

  const creditsContent = await jsExpr(cdp, `document.getElementById('about-tab-credits')?.style.display !== 'none'`);
  assert("Credits tab content visible", creditsContent === true);

  await jsExpr(cdp, `document.getElementById('btn-about-close')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'about close clicked'`);
  await sleep(300);

  const aboutClosed = await jsExpr(cdp, `document.getElementById('about-overlay')?.classList.contains('active') === false`);
  assert("About overlay closes", aboutClosed === true);
});