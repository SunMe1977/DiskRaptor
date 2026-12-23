import { runTest, jsExpr, assert, sleep } from "./test_shared.mjs";

// Trash Recovery is a standalone panel (trashrecovery.js). It is instantiated
// directly so the test never triggers the destructive Tools-menu "Empty Trash"
// action and never mutates the real recycle bin.
runTest("DiskRaptor Trash Recovery Test", 9219, async (cdp) => {
  const panel = await jsExpr(cdp, `
    (async () => {
      if (typeof TrashRecovery !== 'function') return 'no-class';
      if (!window.__trashRecoveryTest) window.__trashRecoveryTest = new TrashRecovery();
      await window.__trashRecoveryTest.open();
      return document.getElementById('trash-panel') ? 'panel-found' : 'no-panel';
    })()
  `);
  assert("Trash Recovery panel renders", panel === "panel-found", `${panel}`);

  const controls = await jsExpr(cdp, `JSON.stringify({
    search: !!document.getElementById('trash-search'),
    type: !!document.getElementById('trash-type'),
    sort: !!document.getElementById('trash-sort'),
    list: !!document.getElementById('trash-list'),
    summary: !!document.getElementById('trash-summary'),
    restoreAll: !!document.getElementById('trash-restore-all'),
    restoreSelected: !!document.getElementById('trash-restore-selected'),
    deleteSelected: !!document.getElementById('trash-delete-selected'),
    close: !!document.getElementById('trash-close')
  })`);
  let c = {};
  try { c = JSON.parse(controls); } catch { /* ignore */ }
  assert("Trash search/filter controls", c.search && c.type && c.sort && c.list && c.summary, controls);
  assert("Trash restore/delete controls", c.restoreAll && c.restoreSelected && c.deleteSelected, controls);

  await jsExpr(cdp, `document.getElementById('trash-close').click(); 'ok'`);
  await sleep(200);
  const hidden = await jsExpr(cdp, `document.getElementById('trash-panel')?.style.display === 'none'`);
  assert("Trash panel closes", hidden === true);
});
