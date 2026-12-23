import { runTest, jsExpr, jsInvoke, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated } from "./test_shared.mjs";

runTest("DiskRaptor Scan History Test", 9244, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("First scan completed", completed);
  await waitForStatsPopulated(cdp);

  // The scan records the scanned path in scan_history.
  const saved = await jsExpr(cdp, `
    (async () => {
      const r = await window.__TAURI__.invoke('load_settings', {});
      const hist = Array.isArray(r && r.scan_history) ? r.scan_history : [];
      return hist.length;
    })()
  `);
  assert("Scan history saved after scan", saved >= 1, `count=${saved}`);

  // Seeding a longer history round-trips through save/load_settings.
  await jsInvoke(cdp, `window.__TAURI__.invoke('save_settings', { settings: { scan_history: ['/seed/1', '/seed/2', '/seed/3', '/seed/4', '/seed/5'], scan_history_pinned: [] } })`);
  const seeded = await jsExpr(cdp, `
    (async () => {
      const r = await window.__TAURI__.invoke('load_settings', {});
      return Array.isArray(r && r.scan_history) ? r.scan_history.length : -1;
    })()
  `);
  assert("Seeded history persists (5 entries)", seeded === 5, `count=${seeded}`);
});
