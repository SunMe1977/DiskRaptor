import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import {
  runTest, jsExpr, jsInvoke, assert, sleep, waitFor,
  startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady,
  clickById
} from "./test_shared.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dr-empty-trash-"));
const fileToTrash = path.join(tmp, "trash-me.txt");
const folderToTrash = path.join(tmp, "trash-folder");

fs.writeFileSync(path.join(tmp, "keep.txt"), "keep");
fs.writeFileSync(fileToTrash, "trash me");
fs.mkdirSync(folderToTrash);
fs.writeFileSync(path.join(folderToTrash, "inner.txt"), "inner content");

async function snapshot(cdp) {
  const raw = await jsExpr(cdp, `JSON.stringify({
    files: Number((document.getElementById('stat-files')?.textContent || '0').replace(/[^0-9]/g, '')),
    dirs: Number((document.getElementById('stat-dirs')?.textContent || '0').replace(/[^0-9]/g, '')),
    sizeText: document.getElementById('stat-size')?.textContent || '',
    rows: Array.from(document.querySelectorAll('.tree-row')).map(r => r.textContent || ''),
    topPaths: ((window.app.state.currentStats || {}).top_files || []).map(f => (typeof f === 'string' ? f : f.path)),
    diagramPaths: ((window.__diagram && window.__diagram.files) || []).map(f => f.path),
    status: (document.getElementById('tree-status') || document.querySelector('.status-bar'))?.textContent || ''
  })`);
  try { return JSON.parse(raw); } catch { return {}; }
}

async function waitGone(cdp, check, label) {
  return waitFor(async () => check(await snapshot(cdp)), { timeout: 8000, label });
}

runTest("DiskRaptor Empty Trash Refresh Test", 9221, async (cdp) => {
  let previousConfirm;
  try {
    previousConfirm = await jsInvoke(cdp, `window.__TAURI__.invoke('load_settings', {})`);
    await jsInvoke(cdp, `window.__TAURI__.invoke('save_settings', { settings: { confirm_delete: false } })`);

    await startScan(cdp, tmp);
    await waitForOverlay(cdp);
    const { completed } = await waitForScanComplete(cdp);
    assert("Scan completed", completed);
    await waitForStatsPopulated(cdp);
    await waitForTreeReady(cdp);

    const before = await snapshot(cdp);
    assert("Initial tree lists all entries", before.rows.length >= 4, `rows=${before.rows.length}`);
    assert("Initial stats count files", before.files === 3, `files=${before.files}`);
    assert("Initial stats count dirs", before.dirs === 2, `dirs=${before.dirs}`);

    // 1) Move file to trash
    await jsExpr(cdp, `
      (function() {
        const row = Array.from(document.querySelectorAll('.tree-row'))
          .find(r => r.textContent.includes('trash-me.txt'));
        if (!row) return 'not-found';
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 120, clientY: 120 }));
        return 'ok';
      })()
    `);
    await sleep(250);
    await jsExpr(cdp, `document.querySelector('#tree-context-menu [data-action="delete"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); 'clicked'`);

    const fileGone = await waitGone(cdp, s => s.files === 2 && !s.rows.join("|").includes("trash-me.txt"), "file delete");
    assert("File moved to trash", fileGone);

    // 2) Move folder to trash
    await jsExpr(cdp, `
      (function() {
        const row = Array.from(document.querySelectorAll('.tree-row'))
          .find(r => r.textContent.includes('trash-folder'));
        if (!row) return 'not-found';
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 120, clientY: 120 }));
        return 'ok';
      })()
    `);
    await sleep(250);
    await jsExpr(cdp, `document.querySelector('#tree-context-menu [data-action="delete"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); 'clicked'`);

    const folderGone = await waitGone(cdp, s => s.files === 1 && s.dirs === 1, "folder delete");
    assert("Folder moved to trash", folderGone);

    const afterTrash = await snapshot(cdp);
    assert("Only keep.txt remains", afterTrash.files === 1 && afterTrash.dirs === 1);

    // 3) Empty Trash via Tools menu
    await clickById(cdp, "btn-tools", 300);
    await sleep(200);

    const emptyTrashResult = await jsExpr(cdp, `
      (function() {
        const items = document.querySelectorAll('.tools-item');
        for (const item of items) {
          const action = item.getAttribute('data-action');
          const text = (item.textContent || '').trim();
          if (action === 'trash' || text.includes('Trash') || text.includes('Empty')) {
            item.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true}));
            return 'clicked-' + action + '-' + text.slice(0, 30);
          }
        }
        return 'not-found';
      })()
    `);
    assert("Empty Trash menu clicked", emptyTrashResult.startsWith("clicked"), emptyTrashResult);

    await sleep(500);

    // Invoke empty_trash
    const invokeResult = await jsInvoke(cdp, "window.__TAURI__.invoke('empty_trash', {})").catch(() => 'error');
    assert("empty_trash invoke succeeds", invokeResult !== 'error', `${invokeResult}`);

    // Wait for trash to be emptied and UI to reflect no ghost entries
    await sleep(1000);

    // Verify list_trash returns empty
    const listTrash = await jsInvoke(cdp, "window.__TAURI__.invoke('list_trash', {})").catch(() => []);
    assert("list_trash returns empty array", Array.isArray(listTrash) && listTrash.length === 0, JSON.stringify(listTrash));

    // Verify tree/stats still show only keep.txt (no ghosts)
    const finalSnap = await snapshot(cdp);
    assert("Final stats unchanged after empty trash", finalSnap.files === 1 && finalSnap.dirs === 1, `files=${finalSnap.files} dirs=${finalSnap.dirs}`);
    assert("No ghost rows in tree", finalSnap.rows.length === 2 && finalSnap.rows.join("|").includes("keep.txt"), `rows=${finalSnap.rows.length}`);
    assert("No ghost entries in Top-Files", !finalSnap.topPaths.join("|").includes("trash-"), `topPaths=${finalSnap.topPaths}`);
    assert("No ghost entries in diagram", !finalSnap.diagramPaths.join("|").includes("trash-"), `diagramPaths=${finalSnap.diagramPaths}`);

    // Verify disk files unchanged
    assert("keep.txt still on disk", fs.existsSync(path.join(tmp, "keep.txt")));
    assert("trash-me.txt still gone", !fs.existsSync(fileToTrash));
    assert("trash-folder still gone", !fs.existsSync(folderToTrash));

  } finally {
    try {
      const restore = previousConfirm && previousConfirm.confirm_delete;
      if (typeof restore === "boolean") {
        await jsInvoke(cdp, `window.__TAURI__.invoke('save_settings', { settings: { confirm_delete: ${restore} } })`);
      }
    } catch { /* ignore */ }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});