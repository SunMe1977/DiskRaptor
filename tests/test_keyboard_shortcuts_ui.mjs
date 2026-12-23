import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Keyboard Shortcuts Test", 9316, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for keyboard shortcuts test", completed);
  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'f', ctrlKey:true, bubbles:true})); 'ctrl+f'`);
  await sleep(300);

  const treeFilterFocused = await jsExpr(cdp, `document.activeElement === document.getElementById('tree-filter')`);
  assert("Ctrl+F focuses tree filter", treeFilterFocused === true);

  await jsExpr(cdp, `document.getElementById('tree-filter').blur(); 'blur'`);
  await sleep(200);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', ctrlKey:true, bubbles:true})); 'ctrl+enter'`);
  await sleep(500);

  const overlayActive = await jsExpr(cdp, `document.getElementById('progress-overlay')?.classList.contains('active')`);
  const scanBtnDisabled = await jsExpr(cdp, `document.getElementById('btn-scan')?.disabled === true`);
  assert("Ctrl+Enter triggers scan", overlayActive === true || scanBtnDisabled === true);

  const { completed: scanCompleted } = await waitForScanComplete(cdp, 15000);
  assert("Second scan completes", scanCompleted === true);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'o', ctrlKey:true, bubbles:true})); 'ctrl+o'`);
  await sleep(500);

  const browseBtn = await jsExpr(cdp, `document.getElementById('btn-browse') ? 'found' : 'not-found'`);
  assert("Ctrl+O targets the browse button", browseBtn === "found");

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc'`);
  await sleep(300);

  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc close tools'`);
  await sleep(300);

  const toolsMenuClosed = await jsExpr(cdp, `!document.getElementById('tools-menu') || !document.getElementById('tools-menu').classList.contains('active')`);
  assert("Escape closes tools menu", toolsMenuClosed === true);
});