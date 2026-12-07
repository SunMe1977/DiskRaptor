import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import {
  runTest, jsExpr, jsInvoke, assert, sleep, waitFor,
  startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady,
} from "./test_shared.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dr-restore-"));
const fileToTrash = path.join(tmp, "restore-me.txt");
const folderToTrash = path.join(tmp, "restore-folder");

fs.writeFileSync(path.join(tmp, "keep.txt"), "keep");
fs.writeFileSync(fileToTrash, "restore me");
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

runTest("DiskRaptor Trash Restore Refresh Test", 9220, async (cdp) => {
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
          .find(r => r.textContent.includes('restore-me.txt'));
        if (!row) return 'not-found';
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 120, clientY: 120 }));
        return 'ok';
      })()
    `);
    await sleep(250);
    await jsExpr(cdp, `document.querySelector('#tree-context-menu [data-action="delete"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); 'clicked'`);

    const fileGone = await waitGone(cdp, s => s.files === 2 && !s.rows.join("|").includes("restore-me.txt"), "file delete");
    assert("File moved to trash", fileGone);
    assert("File gone from disk", !fs.existsSync(fileToTrash));

    // 2) Move folder to trash
    await jsExpr(cdp, `
      (function() {
        const row = Array.from(document.querySelectorAll('.tree-row'))
          .find(r => r.textContent.includes('restore-folder'));
        if (!row) return 'not-found';
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 120, clientY: 120 }));
        return 'ok';
      })()
    `);
    await sleep(250);
    await jsExpr(cdp, `document.querySelector('#tree-context-menu [data-action="delete"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); 'clicked'`);

    const folderGone = await waitGone(cdp, s => s.files === 1 && s.dirs === 1, "folder delete");
    assert("Folder moved to trash", folderGone);
    assert("Folder gone from disk", !fs.existsSync(folderToTrash));

    // 3) Open Trash Recovery panel and restore the file
    await jsExpr(cdp, `
      (async () => {
        if (!window.__trashRecoveryTest) window.__trashRecoveryTest = new TrashRecovery();
        await window.__trashRecoveryTest.open();
        return document.getElementById('trash-panel') ? 'panel-found' : 'no-panel';
      })()
    `);
    await sleep(500);

    // Find and click restore on the file
    const restoreFileResult = await jsExpr(cdp, `
      (function() {
        const list = document.getElementById('trash-list');
        if (!list) return 'no-list';
        const item = Array.from(list.querySelectorAll('.trash-item'))
          .find(i => i.textContent.includes('restore-me.txt'));
        if (!item) return 'not-found';
        const btn = item.querySelector('[data-action="restore"]');
        if (!btn) return 'no-btn';
        btn.click();
        return 'clicked';
      })()
    `);
    assert("Restore file clicked", restoreFileResult === "clicked", restoreFileResult);

    // Wait for restore to complete and tree to refresh
    const fileRestored = await waitFor(async () => {
      const snap = await snapshot(cdp);
      return snap.files === 2 && snap.rows.join("|").includes("restore-me.txt");
    }, { timeout: 8000, label: "file restored" });
    assert("File restored in tree without rescan", fileRestored);
    assert("File back on disk", fs.existsSync(fileToTrash));

    // 4) Restore the folder
    await jsExpr(cdp, `
      (function() {
        const list = document.getElementById('trash-list');
        if (!list) return 'no-list';
        const item = Array.from(list.querySelectorAll('.trash-item'))
          .find(i => i.textContent.includes('restore-folder'));
        if (!item) return 'not-found';
        const btn = item.querySelector('[data-action="restore"]');
        if (!btn) return 'no-btn';
        btn.click();
        return 'clicked';
      })()
    `);

    const folderRestored = await waitFor(async () => {
      const snap = await snapshot(cdp);
      return snap.files === 3 && snap.dirs === 2 && snap.rows.join("|").includes("restore-folder");
    }, { timeout: 8000, label: "folder restored" });
    assert("Folder restored in tree without rescan", folderRestored);
    assert("Folder back on disk", fs.existsSync(folderToTrash));
    assert("Inner file back on disk", fs.existsSync(path.join(folderToTrash, "inner.txt")));

    const finalSnap = await snapshot(cdp);
    assert("Final stats match original", finalSnap.files === 3 && finalSnap.dirs === 2, `files=${finalSnap.files} dirs=${finalSnap.dirs}`);
    assert("Final tree matches original", finalSnap.rows.length === 5, `rows=${finalSnap.rows.length}`);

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