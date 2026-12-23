import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Settings Save Reload Test", 9519, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for settings save test", completed);
  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);
  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="settings"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'settings clicked'`);
  await sleep(500);

  const settingsOverlay = await jsExpr(cdp, `document.getElementById('settings-overlay') ? 'found' : 'not-found'`);
  assert("Settings overlay opens", settingsOverlay === "found");

  const settingsVisible = await jsExpr(cdp, `document.getElementById('settings-overlay')?.style.display !== 'none'`);
  assert("Settings overlay visible", settingsVisible === true);

  const defaultPathInput = await jsExpr(cdp, `document.getElementById('settings-default-path') ? 'found' : 'not-found'`);
  assert("Default path input exists", defaultPathInput === "found");

  let currentPath = '';
  if (defaultPathInput === 'found') {
    currentPath = await jsExpr(cdp, `document.getElementById('settings-default-path').value`);
    assert("Default path has value", typeof currentPath === 'string', `path=${currentPath}`);

    await jsExpr(cdp, `document.getElementById('settings-default-path').value = ${JSON.stringify(currentPath + '_test')}; 'path modified'`);
    await sleep(200);

    const modifiedPath = await jsExpr(cdp, `document.getElementById('settings-default-path').value`);
    assert("Default path modified", modifiedPath === currentPath + '_test', `modified=${modifiedPath}`);
  }

  const scanTimeoutInput = await jsExpr(cdp, `document.getElementById('settings-scan-timeout') ? 'found' : 'not-found'`);
  assert("Scan timeout input exists", scanTimeoutInput === "found");

  if (scanTimeoutInput === 'found') {
    await jsExpr(cdp, `document.getElementById('settings-scan-timeout').value = 300; document.getElementById('settings-scan-timeout').dispatchEvent(new Event('change', {bubbles:true})); 'timeout set'`);
    await sleep(200);

    const timeoutValue = await jsExpr(cdp, `document.getElementById('settings-scan-timeout').value`);
    assert("Scan timeout modified", timeoutValue === '300' || timeoutValue === 300, `value=${timeoutValue}`);
  }

  await jsExpr(cdp, `document.getElementById('settings-save')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'save clicked'`);
  await sleep(800);

  const settingsClosed = await jsExpr(cdp, `document.getElementById('settings-overlay')?.style.display === 'none'`);
  assert("Settings overlay closes after save", settingsClosed === true);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked again'`);
  await sleep(300);
  await jsExpr(cdp, `document.querySelector('.tools-item[data-action="settings"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'settings clicked again'`);
  await sleep(500);

  const settingsReopened = await jsExpr(cdp, `document.getElementById('settings-overlay')?.style.display !== 'none'`);
  assert("Settings overlay reopens", settingsReopened === true);

  if (defaultPathInput === 'found') {
    const reloadedPath = await jsExpr(cdp, `document.getElementById('settings-default-path').value`);
    assert("Settings persisted after reload", reloadedPath === currentPath + '_test', `reloaded=${reloadedPath}`);
  }

  await jsExpr(cdp, `document.getElementById('settings-close')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'settings close'`);
  await sleep(300);
});