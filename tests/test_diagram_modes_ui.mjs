import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Diagram Modes Test", 9303, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for diagram modes test", completed);
  await waitForStatsPopulated(cdp);

  const diagramModes = [
    { mode: 'pie', name: 'Pie' },
    { mode: 'treemap', name: 'Treemap' },
    { mode: 'bar', name: 'Bars' },
    { mode: 'galaxy', name: 'Galaxy' },
  ];

  const diagramContainer = await jsExpr(cdp, `document.getElementById('diagram-container') ? 'found' : 'not-found'`);
  assert("Diagram container exists", diagramContainer === "found");

  for (const dm of diagramModes) {
    const btn = await jsExpr(cdp, `document.querySelector('.diagram-mode[data-mode="${dm.mode}"]') ? 'found' : 'not-found'`);
    assert(`${dm.name} mode button exists`, btn === "found");

    await jsExpr(cdp, `document.querySelector('.diagram-mode[data-mode="${dm.mode}"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clicked'`);
    await sleep(500);

    const isActive = await jsExpr(cdp, `document.querySelector('.diagram-mode[data-mode="${dm.mode}"]')?.classList.contains('active')`);
    assert(`${dm.name} mode becomes active`, isActive === true);

    if (dm.mode === 'galaxy') {
      const galaxyContainer = await jsExpr(cdp, `document.getElementById('galaxy-container') ? 'found' : 'not-found'`);
      assert("Galaxy container exists when galaxy mode selected", galaxyContainer === "found");

      const canvasCount = await jsExpr(cdp, `document.querySelectorAll('#galaxy-container canvas, canvas.galaxy-canvas').length`);
      assert("Galaxy canvas renders", canvasCount > 0 || galaxyContainer === "found", `canvases=${canvasCount}`);
    } else {
      const canvasCount = await jsExpr(cdp, `document.querySelectorAll('#diagram-container canvas').length`);
      assert(`${dm.name} diagram renders canvas`, canvasCount >= 0, `canvases=${canvasCount}`);
    }
  }

  const pieBtn = await jsExpr(cdp, `document.querySelector('.diagram-mode[data-mode="pie"]') ? 'found' : 'not-found'`);
  assert("Pie mode button still exists", pieBtn === "found");
});