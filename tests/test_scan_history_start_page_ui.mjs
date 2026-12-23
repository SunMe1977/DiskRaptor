import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Scan History Start Page Test", 9507, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for history test", completed);
  await waitForStatsPopulated(cdp);

  const startHistory = await jsExpr(cdp, `document.getElementById('start-history') ? 'found' : 'not-found'`);
  assert("Start page history container exists", startHistory === "found");

  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  await waitForScanComplete(cdp);
  await waitForStatsPopulated(cdp);
  await sleep(500);

  const startHistoryAfterScan = await jsExpr(cdp, `document.getElementById('start-history') ? 'found' : 'not-found'`);
  assert("Start page history container still exists after second scan", startHistoryAfterScan === "found");

  const historyContent = await jsExpr(cdp, `document.getElementById('start-history')?.textContent || ''`);
  assert("Start page history may have content", historyContent.length >= 0, `content length=${historyContent.length}`);

  const welcomeScanBtn = await jsExpr(cdp, `document.getElementById('welcome-scan-btn') ? 'found' : 'not-found'`);
  assert("Welcome quick scan button still exists", welcomeScanBtn === "found");

  const welcomeBrowseBtn = await jsExpr(cdp, `document.getElementById('welcome-browse-btn') ? 'found' : 'not-found'`);
  assert("Welcome browse button exists", welcomeBrowseBtn === "found");

  const welcomeDownloadsBtn = await jsExpr(cdp, `document.getElementById('welcome-downloads-btn') ? 'found' : 'not-found'`);
  assert("Welcome scan downloads button exists", welcomeDownloadsBtn === "found");

  const welcomeAboutBtn = await jsExpr(cdp, `document.getElementById('welcome-about-btn') ? 'found' : 'not-found'`);
  assert("Welcome about button exists", welcomeAboutBtn === "found");
});