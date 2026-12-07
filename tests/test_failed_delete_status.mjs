import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import {
  runTest, jsExpr, jsInvoke, assert, sleep, waitFor,
  startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, waitForTreeReady,
  IS_WIN
} from "./test_shared.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dr-fail-delete-"));
const protectedDir = path.join(tmp, "protected_folder");
const fileInProtected = path.join(protectedDir, "secret.txt");
const normalFile = path.join(tmp, "normal.txt");

fs.mkdirSync(protectedDir);
fs.writeFileSync(fileInProtected, "secret");
fs.writeFileSync(normalFile, "normal");

async function snapshot(cdp) {
  const raw = await jsExpr(cdp, `JSON.stringify({
    files: Number((document.getElementById('stat-files')?.textContent || '0').replace(/[^0-9]/g, '')),
    dirs: Number((document.getElementById('stat-dirs')?.textContent || '0').replace(/[^0-9]/g, '')),
    sizeText: document.getElementById('stat-size')?.textContent || '',
    rows: Array.from(document.querySelectorAll('.tree-row')).map(r => r.textContent || ''),
    status: (document.getElementById('tree-status') || document.querySelector('.status-bar'))?.textContent || ''
  })`);
  try { return JSON.parse(raw); } catch { return {}; }
}

runTest("DiskRaptor Failed Delete Status Test", 9222, async (cdp) => {
  let previousConfirm;
  try {
    previousConfirm = await jsInvoke(cdp, `window.__TAURI__.invoke('load_settings', {})`);
    await jsInvoke(cdp, `window.__TAURI__.invoke('save_settings', { settings: { confirm_delete: false } })`);

    // Write protected folder to settings
    const configBase = os.homedir();
    const configDir = path.join(configBase, IS_WIN ? "AppData/Roaming/diskraptor" : ".config/diskraptor");
    fs.mkdirSync(configDir, { recursive: true });
    const settingsFile = path.join(configDir, "settings.json");
    const settingsContent = JSON.stringify({ protectedFolders: [protectedDir] });
    fs.writeFileSync(settingsFile, settingsContent);

    await startScan(cdp, tmp);
    await waitForOverlay(cdp);
    const { completed } = await waitForScanComplete(cdp);
    assert("Scan completed", completed);
    await waitForStatsPopulated(cdp);
    await waitForTreeReady(cdp);

    const before = await snapshot(cdp);
    assert("Initial tree lists all entries", before.rows.length >= 3, `rows=${before.rows.length}`);
    assert("Initial stats count files", before.files === 2, `files=${before.files}`);

    // 1) Try to delete protected file - should fail
    await jsExpr(cdp, `
      (function() {
        const row = Array.from(document.querySelectorAll('.tree-row'))
          .find(r => r.textContent.includes('secret.txt'));
        if (!row) return 'not-found';
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 120, clientY: 120 }));
        return 'ok';
      })()
    `);
    await sleep(250);
    await jsExpr(cdp, `document.querySelector('#tree-context-menu [data-action="delete"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); 'clicked'`);

    // Wait for the operation to complete (it should fail)
    await sleep(1000);

    // Check that status bar shows error, not success
    const afterProtected = await snapshot(cdp);
    assert("Status bar shows error for protected delete", 
      /protected|geschützt|fehler|error|verweigert|denied/i.test(afterProtected.status),
      `status="${afterProtected.status}"`);

    // Verify file still exists on disk
    assert("Protected file still on disk", fs.existsSync(fileInProtected));

    // Verify tree/stats unchanged
    const stillThere = await waitFor(async () => {
      const snap = await snapshot(cdp);
      return snap.files === 2 && snap.rows.join("|").includes("secret.txt");
    }, { timeout: 3000, label: "protected file still there" });
    assert("Tree unchanged after failed delete", stillThere);

    // 2) Normal file delete should still work and show success
    await jsExpr(cdp, `
      (function() {
        const row = Array.from(document.querySelectorAll('.tree-row'))
          .find(r => r.textContent.includes('normal.txt'));
        if (!row) return 'not-found';
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 120, clientY: 120 }));
        return 'ok';
      })()
    `);
    await sleep(250);
    await jsExpr(cdp, `document.querySelector('#tree-context-menu [data-action="delete"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); 'clicked'`);

    const normalGone = await waitFor(async () => {
      const snap = await snapshot(cdp);
      return snap.files === 1 && !snap.rows.join("|").includes("normal.txt");
    }, { timeout: 8000, label: "normal file delete" });
    assert("Normal file deleted successfully", normalGone);

    // Status should now show success/trash
    const afterNormal = await snapshot(cdp);
    assert("Status shows success for normal delete", 
      /trash|papierkorb|gelöscht|deleted|moved/i.test(afterNormal.status),
      `status="${afterNormal.status}"`);

    assert("Normal file gone from disk", !fs.existsSync(normalFile));
    assert("Protected file still on disk", fs.existsSync(fileInProtected));

    // Cleanup settings
    fs.unlinkSync(settingsFile);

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