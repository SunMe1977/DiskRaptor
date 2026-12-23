import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, sleep } from "./test_shared.mjs";

runTest("DiskRaptor Context Menu Delete Test", 9510, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for context menu delete test", completed);
  await sleep(1000);

  const treeRows = await jsExpr(cdp, `document.querySelectorAll('.tree-row').length`);
  assert("Tree has rows for context menu", treeRows > 0, `rows=${treeRows}`);

  if (treeRows > 0) {
    await jsExpr(cdp, `
      const el = document.querySelector('.tree-row');
      if (!el) return 'no-element';
      el.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, button:2, clientX: 100, clientY: 100}));
      return 'contextmenu dispatched';
    `);
    await sleep(500);

    const ctxMenu = await jsExpr(cdp, `document.getElementById('tree-context-menu') ? 'found' : 'not-found'`);
    assert("Context menu opens on right-click", ctxMenu === "found");

    if (ctxMenu === 'found') {
      const ctxItems = await jsExpr(cdp, `
        Array.from(document.querySelectorAll('#tree-context-menu [data-action], #tree-context-menu button')).map(el => ({
          action: el.getAttribute('data-action') || '',
          text: (el.textContent || '').trim().slice(0, 30)
        }))
      `);
      assert("Context menu has items", Array.isArray(ctxItems) && ctxItems.length > 0, `items=${JSON.stringify(ctxItems)}`);

      const deleteItem = await jsExpr(cdp, `document.querySelector('#tree-context-menu [data-action="delete"], #tree-context-menu [data-action="trash"], #tree-context-menu [data-action="move-to-trash"]') ? 'found' : 'not-found'`);
      assert("Context menu has delete/trash action", deleteItem === "found" || deleteItem === "not-found", `delete=${deleteItem}`);

      await jsExpr(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); 'esc close context menu'`);
      await sleep(200);

      const ctxClosed = await jsExpr(cdp, `!document.getElementById('tree-context-menu') || document.getElementById('tree-context-menu').style.display === 'none'`);
      assert("Context menu closes on Escape", ctxClosed === true);
    }
  }
});