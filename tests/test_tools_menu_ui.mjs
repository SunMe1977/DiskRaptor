import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Tools Menu Test", 9307, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for tools menu test", completed);
  await waitForStatsPopulated(cdp);

  const toolsBtn = await jsExpr(cdp, `document.getElementById('btn-tools') ? 'found' : 'not-found'`);
  assert("Tools button exists", toolsBtn === "found");

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clicked'`);
  await sleep(300);

  const toolsMenu = await jsExpr(cdp, `document.getElementById('tools-menu') ? 'found' : 'not-found'`);
  assert("Tools menu opens", toolsMenu === "found");

  const toolItems = [
    { action: 'exit', name: 'Exit' },
    { action: 'open-current', name: 'Open Current Folder' },
    { action: 'scan-downloads', name: 'Scan Downloads' },
    { action: 'scan-trash', name: 'Scan Trash' },
    { action: 'find-files', name: 'Find Files' },
    { action: 'empty-folders', name: 'Empty Folders' },
    { action: 'cleanup-downloads', name: 'Downloads Cleanup' },
    { action: 'smart-tools', name: 'S.M.A.R.T. Tools' },
    { action: 'browser-tools', name: 'Clean Browser Tools' },
    { action: 'apfs-snapshots', name: 'APFS & Purgeable' },
    { action: 'duplicates', name: 'Find Duplicates' },
    { action: 'export-html', name: 'Export HTML Report' },
    { action: 'settings', name: 'Preferences' },
    { action: 'reset-view', name: 'Reset View' },
    { action: 'clear-scan', name: 'Clear Scan' },
    { action: 'trash', name: 'Empty Trash' },
    { action: 'ram-optimize', name: 'Memory Optimizer' },
  ];

  for (const item of toolItems) {
    const toolItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="${item.action}"]') ? 'found' : 'not-found'`);
    assert(`${item.name} tool item exists`, toolItem === "found");
  }

  const settingsItem = await jsExpr(cdp, `document.querySelector('.tools-item[data-action="settings"]') ? 'found' : 'not-found'`);
  assert("Settings tool item exists", settingsItem === "found");

  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="settings"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clicked'`);
  await sleep(500);

  const settingsOverlay = await jsExpr(cdp, `document.getElementById('settings-overlay') ? 'found' : 'not-found'`);
  assert("Settings overlay opens from tools menu", settingsOverlay === "found");

  const settingsVisible = await jsExpr(cdp, `document.getElementById('settings-overlay')?.style.display !== 'none'`);
  assert("Settings overlay is visible", settingsVisible === true);

  await jsExpr(cdp, `document.getElementById('settings-close')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'closed'`);
  await sleep(300);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc'`);
  await sleep(200);

  const menuClosed = await jsExpr(cdp, `!document.getElementById('tools-menu') || document.getElementById('tools-menu').classList.contains('active') === false`);
  assert("Tools menu closes on Escape", menuClosed === true);
});