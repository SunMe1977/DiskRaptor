import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Keyboard Shortcuts Test", 9316, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for keyboard shortcuts test", completed);
  await waitForStatsPopulated(cdp);

  // Ctrl+F focuses the tree filter input.
  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'f', ctrlKey:true, bubbles:true})); 'ctrl+f'`);
  await sleep(300);
  const treeFilterFocused = await jsExpr(cdp, `document.activeElement === document.getElementById('tree-filter')`);
  assert("Ctrl+F focuses tree filter", treeFilterFocused === true);

  // Tools menu opens on click and closes on Escape.
  await jsExpr(cdp, `document.getElementById('btn-tools')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'tools clicked'`);
  await sleep(300);
  const menuOpen = await jsExpr(cdp, `document.getElementById('tools-menu')?.classList.contains('active') === true`);
  assert("Tools menu opens on click", menuOpen === true);

  await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc'`);
  await sleep(300);
  const menuClosed = await jsExpr(cdp, `document.getElementById('tools-menu')?.classList.contains('active') === false`);
  assert("Escape closes tools menu", menuClosed === true);
});
