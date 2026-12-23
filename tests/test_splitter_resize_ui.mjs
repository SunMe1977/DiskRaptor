import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Splitter Resize Test", 9317, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for splitter resize test", completed);
  await waitForStatsPopulated(cdp);

  const hSplitter = await jsExpr(cdp, `document.getElementById('h-splitter') ? 'found' : 'not-found'`);
  assert("Horizontal splitter exists", hSplitter === "found");

  const vSplitter = await jsExpr(cdp, `document.getElementById('v-splitter') ? 'found' : 'not-found'`);
  assert("Vertical splitter exists", vSplitter === "found");

  const tfSplitter = await jsExpr(cdp, `document.getElementById('tf-splitter') ? 'found' : 'not-found'`);
  assert("Topfiles splitter exists", tfSplitter === "found");

  const leftColumn = await jsExpr(cdp, `document.getElementById('left-column') ? 'found' : 'not-found'`);
  assert("Left column exists", leftColumn === "found");

  const detailPanel = await jsExpr(cdp, `document.getElementById('detail-panel') ? 'found' : 'not-found'`);
  assert("Detail panel exists", detailPanel === "found");

  const leftColumnWidth = await jsExpr(cdp, `document.getElementById('left-column').offsetWidth`);
  assert("Left column has width", leftColumnWidth > 0, `width=${leftColumnWidth}`);

  const detailPanelWidth = await jsExpr(cdp, `document.getElementById('detail-panel').offsetWidth`);
  assert("Detail panel has width", detailPanelWidth > 0, `width=${detailPanelWidth}`);

  const treePanel = await jsExpr(cdp, `document.getElementById('tree-panel') ? 'found' : 'not-found'`);
  assert("Tree panel exists", treePanel === "found");

  const diagramPanel = await jsExpr(cdp, `document.getElementById('diagram-panel') ? 'found' : 'not-found'`);
  assert("Diagram panel exists", diagramPanel === "found");

  const treePanelHeight = await jsExpr(cdp, `document.getElementById('tree-panel').offsetHeight`);
  assert("Tree panel has height", treePanelHeight > 0, `height=${treePanelHeight}`);

  const diagramPanelHeight = await jsExpr(cdp, `document.getElementById('diagram-panel').offsetHeight`);
  assert("Diagram panel has height", diagramPanelHeight > 0, `height=${diagramPanelHeight}`);

  await jsExpr(cdp, `
    const splitter = document.getElementById('h-splitter');
    const treePanel = document.getElementById('tree-panel');
    const diagramPanel = document.getElementById('diagram-panel');
    if (splitter && treePanel && diagramPanel) {
      const rect = splitter.getBoundingClientRect();
      const startY = rect.top + rect.height / 2;
      document.dispatchEvent(new MouseEvent('mousedown', {clientX: rect.left, clientY: startY, bubbles:true, cancelable:true}));
      document.dispatchEvent(new MouseEvent('mousemove', {clientX: rect.left, clientY: startY + 100, bubbles:true, cancelable:true}));
      document.dispatchEvent(new MouseEvent('mouseup', {clientX: rect.left, clientY: startY + 100, bubbles:true, cancelable:true}));
    }
    'h-splitter dragged'
  `);
  await sleep(300);

  const newTreeHeight = await jsExpr(cdp, `document.getElementById('tree-panel').offsetHeight`);
  const newDiagramHeight = await jsExpr(cdp, `document.getElementById('diagram-panel').offsetHeight`);
  assert("Horizontal splitter drag changes panel heights", newTreeHeight !== treePanelHeight || newDiagramHeight !== diagramPanelHeight, `tree: ${treePanelHeight}->${newTreeHeight}, diagram: ${diagramPanelHeight}->${newDiagramHeight}`);

  await jsExpr(cdp, `
    const splitter = document.getElementById('v-splitter');
    const leftColumn = document.getElementById('left-column');
    const detailPanel = document.getElementById('detail-panel');
    if (splitter && leftColumn && detailPanel) {
      const rect = splitter.getBoundingClientRect();
      const startX = rect.left + rect.width / 2;
      document.dispatchEvent(new MouseEvent('mousedown', {clientX: startX, clientY: rect.top, bubbles:true, cancelable:true}));
      document.dispatchEvent(new MouseEvent('mousemove', {clientX: startX + 100, clientY: rect.top, bubbles:true, cancelable:true}));
      document.dispatchEvent(new MouseEvent('mouseup', {clientX: startX + 100, clientY: rect.top, bubbles:true, cancelable:true}));
    }
    'v-splitter dragged'
  `);
  await sleep(300);

  const newLeftWidth = await jsExpr(cdp, `document.getElementById('left-column').offsetWidth`);
  const newDetailWidth = await jsExpr(cdp, `document.getElementById('detail-panel').offsetWidth`);
  assert("Vertical splitter drag changes panel widths", newLeftWidth !== leftColumnWidth || newDetailWidth !== detailPanelWidth, `left: ${leftColumnWidth}->${newLeftWidth}, detail: ${detailPanelWidth}->${newDetailWidth}`);
});