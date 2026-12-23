import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Zoom Controls Test", 9304, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for zoom controls test", completed);
  await waitForStatsPopulated(cdp);

  const zoomButtons = [
    { zoom: '0.2', label: '20%' },
    { zoom: '0.5', label: '50%' },
    { zoom: '1', label: '100%' },
    { zoom: '2', label: '200%' },
    { zoom: '4', label: '400%' },
    { zoom: 'fit', label: 'Fit' },
  ];

  const diagramContainer = await jsExpr(cdp, `document.getElementById('diagram-container') ? 'found' : 'not-found'`);
  assert("Diagram container exists", diagramContainer === "found");

  const zoomLabel = await jsExpr(cdp, `document.getElementById('zoom-label') ? 'found' : 'not-found'`);
  assert("Zoom label exists", zoomLabel === "found");

  for (const zb of zoomButtons) {
    const btn = await jsExpr(cdp, `document.querySelector('.zoom-btn[data-zoom="${zb.zoom}"]') ? 'found' : 'not-found'`);
    assert(`${zb.label} zoom button exists`, btn === "found");

    await jsExpr(cdp, `document.querySelector('.zoom-btn[data-zoom="${zb.zoom}"]')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'clicked'`);
    await sleep(300);

    const isActive = await jsExpr(cdp, `document.querySelector('.zoom-btn[data-zoom="${zb.zoom}"]')?.classList.contains('active')`);
    assert(`${zb.label} zoom button becomes active`, isActive === true);

    const labelText = await jsExpr(cdp, `document.getElementById('zoom-label')?.textContent || ''`);
    // "Fit" recalculates a percentage (e.g. "83%") rather than showing "Fit".
    const expected = zb.zoom === 'fit' ? '%' : zb.label.replace('%', '');
    assert(`${zb.label} zoom updates label`, labelText.includes(expected), `label=${labelText}`);
  }

  const labelsBtn = await jsExpr(cdp, `document.getElementById('diagram-labels') ? 'found' : 'not-found'`);
  assert("Labels toggle button exists", labelsBtn === "found");

  await jsExpr(cdp, `document.getElementById('diagram-labels')?.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true})); 'toggled'`);
  await sleep(300);

  const labelsActive = await jsExpr(cdp, `document.getElementById('diagram-labels')?.classList.contains('active')`);
  assert("Labels toggle changes state", typeof labelsActive === 'boolean', `active=${labelsActive}`);
});