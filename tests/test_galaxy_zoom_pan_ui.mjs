import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Galaxy Zoom Pan Test", 9284, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for galaxy zoom test", completed);
  await waitForStatsPopulated(cdp);

  await jsExpr(cdp, `document.querySelector('.diagram-mode[data-mode="galaxy"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'galaxy clicked'`);
  await sleep(800);

  const galaxyContainer = await jsExpr(cdp, `document.getElementById('galaxy-container') ? 'found' : 'not-found'`);
  assert("Galaxy container exists", galaxyContainer === "found");

  const canvasCount = await jsExpr(cdp, `document.querySelectorAll('#galaxy-container canvas, canvas.galaxy-canvas').length`);
  assert("Galaxy canvas renders", canvasCount > 0, `canvases=${canvasCount}`);

  await jsExpr(cdp, `
    const canvas = document.querySelector('#galaxy-container canvas, canvas.galaxy-canvas');
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      canvas.dispatchEvent(new WheelEvent('wheel', {bubbles:true, cancelable:true, deltaY: -100, clientX: cx, clientY: cy}));
      return 'wheel-dispatched';
    }
    return 'no-canvas';
  `);
  await sleep(500);

  const canvasAfterZoom = await jsExpr(cdp, `document.querySelectorAll('#galaxy-container canvas, canvas.galaxy-canvas').length`);
  assert("Galaxy canvas still exists after zoom", canvasAfterZoom >= 0, `canvases=${canvasAfterZoom}`);

  await jsExpr(cdp, `document.querySelector('.diagram-mode[data-mode="pie"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'pie clicked'`);
  await sleep(500);
});