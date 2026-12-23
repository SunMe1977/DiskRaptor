import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Settings Dialog Test", 9308, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for settings dialog test", completed);
  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);
  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="settings"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'settings clicked'`);
  await sleep(500);

  const settingsOverlay = await jsExpr(cdp, `document.getElementById('settings-overlay') ? 'found' : 'not-found'`);
  assert("Settings overlay opens", settingsOverlay === "found");

  const settingsVisible = await jsExpr(cdp, `document.getElementById('settings-overlay')?.style.display !== 'none'`);
  assert("Settings overlay is visible", settingsVisible === true);

  const defaultPathInput = await jsExpr(cdp, `document.getElementById('settings-default-path') ? 'found' : 'not-found'`);
  assert("Default path input exists", defaultPathInput === "found");

  const scanTimeoutInput = await jsExpr(cdp, `document.getElementById('settings-scan-timeout') ? 'found' : 'not-found'`);
  assert("Scan timeout input exists", scanTimeoutInput === "found");

  const themeSelect = await jsExpr(cdp, `document.getElementById('settings-theme') ? 'found' : 'not-found'`);
  assert("Theme select exists", themeSelect === "found");

  const themeOptions = await jsExpr(cdp, `Array.from(document.getElementById('settings-theme').options).map(o => o.value)`);
  assert("Theme select has options", Array.isArray(themeOptions) && themeOptions.includes('auto') && themeOptions.includes('dark') && themeOptions.includes('light'), `options=${JSON.stringify(themeOptions)}`);

  const langSelect = await jsExpr(cdp, `document.getElementById('settings-language') ? 'found' : 'not-found'`);
  assert("Language select exists", langSelect === "found");

  const accentColor = await jsExpr(cdp, `document.getElementById('settings-accent') ? 'found' : 'not-found'`);
  assert("Accent color picker exists", accentColor === "found");

  const confirmDelete = await jsExpr(cdp, `document.getElementById('settings-confirm-delete') ? 'found' : 'not-found'`);
  assert("Confirm delete checkbox exists", confirmDelete === "found");

  const disableTray = await jsExpr(cdp, `document.getElementById('settings-disable-tray') ? 'found' : 'not-found'`);
  assert("Disable tray checkbox exists", disableTray === "found");

  const followSymlinks = await jsExpr(cdp, `document.getElementById('settings-follow-symlinks') ? 'found' : 'not-found'`);
  assert("Follow symlinks checkbox exists", followSymlinks === "found");

  const diagramSelect = await jsExpr(cdp, `document.getElementById('settings-diagram') ? 'found' : 'not-found'`);
  assert("Diagram mode select exists", diagramSelect === "found");

  const schedEnabled = await jsExpr(cdp, `document.getElementById('settings-sched-enabled') ? 'found' : 'not-found'`);
  assert("Scheduled reports enabled checkbox exists", schedEnabled === "found");

  const autoStart = await jsExpr(cdp, `document.getElementById('settings-autostart') ? 'found' : 'not-found'`);
  assert("Auto start checkbox exists", autoStart === "found");

  await jsExpr(cdp, `document.getElementById('settings-close')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'closed'`);
  await sleep(300);

  const settingsClosed = await jsExpr(cdp, `document.getElementById('settings-overlay')?.style.display === 'none'`);
  assert("Settings overlay closes", settingsClosed === true);
});