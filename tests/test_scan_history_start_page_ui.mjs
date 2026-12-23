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

  const historyCount = await jsExpr(cdp, `(async () => { const r = await window.__TAURI__.invoke('load_settings', {}); return Array.isArray(r && r.scan_history) ? r.scan_history.length : -1; })()`);
  assert("Scan history saved after scans", historyCount >= 1, `count=${historyCount}`);

  const welcomeScanBtn = await jsExpr(cdp, `document.getElementById('welcome-scan-btn') ? 'found' : 'not-found'`);
  assert("Welcome quick scan button still exists", welcomeScanBtn === "found");

  const welcomeBrowseBtn = await jsExpr(cdp, `document.getElementById('welcome-browse-btn') ? 'found' : 'not-found'`);
  assert("Welcome browse button exists", welcomeBrowseBtn === "found");

  const welcomeDownloadsBtn = await jsExpr(cdp, `document.getElementById('welcome-downloads-btn') ? 'found' : 'not-found'`);
  assert("Welcome scan downloads button exists", welcomeDownloadsBtn === "found");

  const welcomeAboutBtn = await jsExpr(cdp, `document.getElementById('welcome-about-btn') ? 'found' : 'not-found'`);
  assert("Welcome about button exists", welcomeAboutBtn === "found");
});