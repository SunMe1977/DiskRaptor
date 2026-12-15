import { runTest, jsInvoke, assert, sleep } from "./test_shared.mjs";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// End-to-end trash round-trip: move a real file to the system trash via the
// same IPC the UI uses (delete_path), then confirm it shows up in list_trash
// by its original name. Catches the recycle-bin path (virtual ::{...}) and
// $I/$R metadata regressions that broke scan-trash / trash recovery.
runTest("DiskRaptor Trash Move + List Round-trip", 9292, async (cdp) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dr-trash-rt-"));
  const fileName = "dr-trash-me-" + Date.now() + ".txt";
  const filePath = path.join(tmp, fileName);
  fs.writeFileSync(filePath, "trash round-trip test content");

  try {
    const del = await jsInvoke(cdp, `window.__TAURI__.invoke('delete_path', ${JSON.stringify({ path: filePath })})`);
    assert("delete_path moved file to trash", !(del && del.success === false), `del=${JSON.stringify(del)}`);

    assert("file removed from original location", !fs.existsSync(filePath));

    // Let the trash metadata settle (esp. Windows $I/$R files).
    await sleep(500);

    const raw = await jsInvoke(cdp, "window.__TAURI__.invoke('list_trash', {})");
    const trash = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.data) ? raw.data : []);
    assert("list_trash returns an array", Array.isArray(trash), `type=${typeof raw}`);

    const found = Array.isArray(trash) && trash.some((t) => {
      const s = String((t && (t.name || t.original_path)) || "");
      return s.includes(fileName);
    });
    assert("trashed file appears in list_trash by name", found, `trash=${JSON.stringify(trash).slice(0, 400)}`);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best-effort */ }
  }
});
