import { runTest, jsExpr, assert, waitFor, setValue, clickById, waitForStatsPopulated, waitForScanComplete } from "./test_shared.mjs";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// Regression test for "diagram click → jump to file in tree". Builds a real
// directory with nested files, scans it, then fires the exact event a diagram
// click produces and asserts the tree selects the file. This exercises the
// path-to-arena resolution that used to break for deep (not-yet-loaded)
// directories.
runTest("DiskRaptor Diagram Jump-to-Tree", 9291, async (cdp) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dr-jump-"));
  const nested = path.join(tmp, "alpha", "beta");
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(tmp, "root.txt"), "r".repeat(512));
  fs.writeFileSync(path.join(tmp, "alpha", "mid.txt"), "m".repeat(1024));
  const deepFile = path.join(nested, "deep.txt");
  fs.writeFileSync(deepFile, "d".repeat(4096)); // largest → guaranteed top file

  try {
    await setValue(cdp, "scan-path", tmp);
    await clickById(cdp, "btn-scan", 200);
    const { completed } = await waitForScanComplete(cdp, 60000);
    assert("scan completed", completed === true, `completed=${completed}`);
    if (!completed) return;
    await waitForStatsPopulated(cdp);

    // Fire the same event a diagram click dispatches.
    await jsExpr(cdp, `window.dispatchEvent(new CustomEvent('diagram-jump-to-path', { detail: { path: ${JSON.stringify(deepFile)} } })); 'dispatched'`);

    const jumped = await waitFor(async () => {
      const sel = await jsExpr(cdp, `window.__treeView && window.__treeView.selectedIndex`);
      const status = await jsExpr(cdp, `document.querySelector('.status-bar')?.textContent || ''`);
      // selectedIndex becomes the arena index of the found node (non-null),
      // and the status bar echoes the jumped path regardless of locale.
      return (typeof sel === "number" && sel !== null) || status.includes(path.basename(deepFile));
    }, { timeout: 8000, interval: 100, label: "tree jump" });

    assert("tree jumped to the deep file", jumped === true);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best-effort */ }
  }
});
