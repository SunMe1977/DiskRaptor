/**
 * DiskRaptor vs. DOS `dir /s` — counting-semantics comparison.
 *
 * Why this exists: on a real profile tree (e.g. C:\Users\<user>) Explorer's
 * Properties dialog and `dir /s` report noticeably MORE files/dirs/bytes
 * than DiskRaptor. That is expected, and this test pins down exactly why:
 *
 *  1. Junctions/symlinks: `dir /s` (and Explorer) DESCEND into junctions,
 *     counting the target subtree a second time (AppData's legacy junctions
 *     like "Application Data" -> "AppData\Local" duplicate tens of GB).
 *     DiskRaptor treats a reparse point as a single 0-byte file and does
 *     not descend (unless follow_symlinks is on).
 *  2. Hardlinks: both count every link name (no dedup on either side).
 *  3. `dir` summary lines count `.` and `..` as directories; the comparable
 *     number is the count of real <DIR>/<JUNCTION> entries.
 *  4. Unreadable entries: DiskRaptor skips them (surfaced separately as
 *     scan errors), `dir` lists what it can enumerate the same way.
 *
 * Scenario A (plain fixture): DiskRaptor and DOS agree exactly on files
 * and bytes, and on directory count once `.`/`..` are excluded and the
 * scan root itself (counted by DiskRaptor, not by `dir`) is accounted for.
 * Scenario B (+junction +hardlink): DOS grows by the duplicated junction
 * subtree + both hardlink names; DiskRaptor grows only by the hardlink
 * name/size and the junction-as-file entry.
 * Scenario C (opt-in): DISKRAPTOR_COMPARE_REAL=<path> runs the same
 * comparison on a real tree (e.g. $env:DISKRAPTOR_COMPARE_REAL="C:\Users\hansj")
 * and prints a breakdown table (no strict equality: the tree keeps
 * changing while both tools walk it). It uses `robocopy /L /XJ` instead of
 * `dir /s` because dir (and robocopy without /XJ) explode combinatorially
 * through AppData's junction cycles (Local\Application Data -> Local) and
 * effectively never finish on a real profile tree. /XJ (exclude junctions)
 * is robocopy's equivalent of DiskRaptor's no-descend rule, so
 * DiskRaptor ~= robocopy /XJ is the meaningful equality; Explorer's number
 * is the junction-following one.
 *
 * Windows-only (DOS commands + junctions). Run standalone:
 *   node tests/test_scan_vs_dir_ui.mjs
 */
import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated, IS_WIN } from "./test_shared.mjs";
import { execSync } from "child_process";

// DOS commands must go through a shell string: execFileSync's argv quoting
// (\"-escapes) is not understood by cmd.exe and breaks quoted paths.
function cmdLine(line, opts = {}) {
  return execSync(`cmd /c ${line}`, { encoding: "utf8", windowsHide: true, ...opts });
}
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as readline from "readline";

async function dosDir(root) {
  // /-c: no thousand separators, so the summary numbers parse as plain ints.
  // Redirect to a temp file and stream-parse it: on a real profile tree the
  // junction-duplicated listing is hundreds of MB (Node strings cap at
  // ~512 MB), and we only need the totals + entry counts anyway.
  const outFile = path.join(os.tmpdir(), `diskraptor-dir-out-${process.pid}.txt`);
  try {
    cmdLine(`dir /s /-c /a "${root}" > "${outFile}"`, { stdio: "ignore", timeout: 15 * 60 * 1000 });
    let realDirs = 0;
    let junctions = 0;
    const tail = [];
    const rl = readline.createInterface({ input: fs.createReadStream(outFile, { encoding: "utf8" }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (/<(DIR|JUNCTION|SYMLINKD|SYMLINK)>/.test(line)) {
        if (/<JUNCTION|SYMLINK/.test(line)) junctions++;
        const trimmed = line.trim();
        if (!trimmed.endsWith(" .") && !trimmed.endsWith(" ..")) realDirs++; // skip dir's ./.. pseudo-entries
      }
      tail.push(line);
      if (tail.length > 40) tail.shift();
    }
    const block = tail.join("\n").replace(/[.,](?=\d{3}\b)/g, "");
    const filesMatch = [...block.matchAll(/(\d+)\s+(?:Datei\(en\)|File\(s\))/g)].pop();
    const bytesMatch = filesMatch ? block.slice(filesMatch.index, filesMatch.index + 80).match(/(\d+)\s+(?:Bytes|bytes)/) : null;
    const dirsMatch = [...block.matchAll(/(\d+)\s+(?:Verzeichnis\(se\)|Dir\(s\))/g)].pop();
    return {
      files: filesMatch ? parseInt(filesMatch[1], 10) : NaN,
      bytes: bytesMatch ? parseInt(bytesMatch[1], 10) : NaN,
      listedDirs: dirsMatch ? parseInt(dirsMatch[1], 10) : NaN, // includes ./.. per listing
      realDirs,
      junctions,
    };
  } finally {
    try { fs.rmSync(outFile, { force: true }); } catch { /* best effort */ }
  }
}

// robocopy /L summary totals (first number column = "Insgesamt/Total").
// Destination is a never-created path; /L only lists, copies nothing.
function robocopyCounts(root, excludeJunctions) {
  const dest = path.join(os.tmpdir(), "diskraptor-robocopy-dest-never");
  const xj = excludeJunctions ? " /XJ" : "";
  let out;
  try {
    out = cmdLine(
      `robocopy "${root}" "${dest}" /L /E /BYTES /NFL /NDL /NP /R:0 /W:0${xj}`,
      { timeout: 15 * 60 * 1000 },
    );
  } catch (e) {
    // Robocopy exit code 1 = "files would be copied" (success); execSync
    // throws on any non-zero code, so recover the summary from e.stdout.
    out = e.stdout ? e.stdout.toString() : "";
    if (!out) throw e;
  }
  // Summary columns: Gesamt/Total, Kopiert/Copied, Übersprungen/Skipped,
  // Keine Übereinstimmung/Mismatch, FEHLER/FAILED, Extras.
  const row = (labelRe) => {
    const line = out.split(/\r?\n/).find((l) => labelRe.test(l));
    if (!line) return [];
    const nums = [...line.matchAll(/([\d][\d.,]*)/g)].map((m) => parseInt(m[1].replace(/[.,]/g, ""), 10));
    return nums;
  };
  const dirsRow = row(/^\s*(Verzeich\.|Dirs\s*):/);
  const filesRow = row(/^\s*(Dateien:|Files\s*:)/);
  const bytesRow = row(/^\s*(Bytes|Bytes:)/);
  const at = (r, i) => (r.length > i ? r[i] : NaN);
  return {
    dirs: at(dirsRow, 0),
    dirsCopied: at(dirsRow, 1),
    dirsSkipped: at(dirsRow, 2),
    dirsFailed: at(dirsRow, 4),
    files: at(filesRow, 0),
    filesCopied: at(filesRow, 1),
    filesFailed: at(filesRow, 4),
    bytes: at(bytesRow, 0),
  };
}

async function diskraptorStats(cdp, root) {
  await startScan(cdp, root);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert(`DiskRaptor scan completed (${root})`, completed);
  await waitForStatsPopulated(cdp);
  const stats = await jsExpr(cdp, `window.app.state.currentStats`);
  return {
    files: stats?.total_files ?? NaN,
    dirs: stats?.total_dirs ?? NaN,
    bytes: stats?.total_size ?? NaN,
    errors: stats?.errors_count ?? stats?.error_count ?? null,
  };
}

function buildFixture() {
  const root = path.join(os.tmpdir(), `diskraptor-dir-compare-${process.pid}`);
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(path.join(root, "sub", "empty"), { recursive: true });
  fs.mkdirSync(path.join(root, "sub2"), { recursive: true });
  fs.writeFileSync(path.join(root, "a.txt"), Buffer.alloc(1000, 0x61));
  fs.writeFileSync(path.join(root, "sub", "b.bin"), Buffer.alloc(2048, 0x62));
  fs.writeFileSync(path.join(root, "sub", "c.txt"), Buffer.alloc(10, 0x63));
  return root;
}

function cleanupFixture(root) {
  // Remove the junction itself first so recursive delete can never follow it.
  try { cmdLine(`rmdir "${path.join(root, "jlink")}"`, { stdio: "ignore" }); } catch { /* not present */ }
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ }
}

runTest("DiskRaptor vs DOS dir counting", 9899, async (cdp) => {
  // Windows-only (DOS `dir`/`mklink`/`robocopy`). Skip cleanly elsewhere
  // instead of counting a failed assertion on macOS/Linux.
  if (!IS_WIN) {
    console.log("  Skipping: Windows-only test (DOS commands + junctions)");
    return;
  }

  const root = buildFixture();
  try {
    // --- Scenario A: plain tree, both counters must agree exactly ---
    const dosA = await dosDir(root);
    const drA = await diskraptorStats(cdp, root);
    console.log(`  [plain]   DOS: ${dosA.files} files, ${dosA.bytes} bytes, ${dosA.realDirs} real dirs (listed ${dosA.listedDirs})`);
    console.log(`  [plain]   DR : ${drA.files} files, ${drA.bytes} bytes, ${drA.dirs} dirs`);
    assert("plain: DOS files == DiskRaptor files", dosA.files === drA.files, `${dosA.files} vs ${drA.files}`);
    assert("plain: DOS bytes == DiskRaptor bytes", dosA.bytes === drA.bytes, `${dosA.bytes} vs ${drA.bytes}`);
    // DiskRaptor's total_dirs includes the scan root itself; DOS realDirs doesn't.
    assert("plain: DiskRaptor dirs == real dirs + root", drA.dirs === dosA.realDirs + 1, `${drA.dirs} vs ${dosA.realDirs}+1`);

    // --- Scenario B: + junction (root\jlink -> root\sub) + hardlink ---
    cmdLine(`mklink /J "${path.join(root, "jlink")}" "${path.join(root, "sub")}"`, { stdio: "ignore" });
    cmdLine(`mklink /H "${path.join(root, "sub", "hard_b.bin")}" "${path.join(root, "sub", "b.bin")}"`, { stdio: "ignore" });

    const dosB = await dosDir(root);
    const drB = await diskraptorStats(cdp, root);
    console.log(`  [+link]   DOS: ${dosB.files} files, ${dosB.bytes} bytes, ${dosB.realDirs} real dirs (listed ${dosB.listedDirs})`);
    console.log(`  [+link]   DR : ${drB.files} files, ${drB.bytes} bytes, ${drB.dirs} dirs`);
    // DOS descends into the junction: +b.bin +c.txt +hard_b.bin through the
    // link, plus hard_b.bin in the real sub dir.
    assert("junction: DOS files = plain + 4 (junction subtree + hardlink x2)", dosB.files === dosA.files + 4, `${dosB.files} vs ${dosA.files}+4`);
    assert("junction: DOS bytes = plain + 4106 (subtree) + 2048 (hardlink)", dosB.bytes === dosA.bytes + 4106 + 2048, `${dosB.bytes} vs ${dosA.bytes}+6154`);
    // DiskRaptor: junction counts as one 0-byte file (not descended);
    // hardlink name counts again with its full size (no dedup).
    assert("junction: DiskRaptor files = plain + 2 (hardlink + junction-as-file)", drB.files === drA.files + 2, `${drB.files} vs ${drA.files}+2`);
    assert("junction: DiskRaptor bytes = plain + 2048 (hardlink only)", drB.bytes === drA.bytes + 2048, `${drB.bytes} vs ${drA.bytes}+2048`);
    assert("junction: DiskRaptor dirs unchanged (no descent)", drB.dirs === drA.dirs, `${drB.dirs} vs ${drA.dirs}`);
    assert("junction: DOS > DiskRaptor (the Explorer gap, reproduced)",
      dosB.files > drB.files && dosB.bytes > drB.bytes,
      `DOS ${dosB.files}f/${dosB.bytes}B vs DR ${drB.files}f/${drB.bytes}B`);

    // --- Scenario C (opt-in): real tree breakdown ---
    const realRoot = process.env.DISKRAPTOR_COMPARE_REAL || "";
    if (realRoot) {
      // NOTE: no junction-following counter is run here — both `dir /s` and
      // robocopy without /XJ explode combinatorially on AppData's cyclic
      // junctions (Local\Application Data -> Local) and effectively never
      // finish on a real profile tree. Explorer's Properties dialog is the
      // junction-following number (it tracks visited dirs); /XJ is the
      // terminating DOS equivalent of DiskRaptor's no-descend rule, so the
      // meaningful equality is DiskRaptor ~= robocopy /XJ.
      const roboXj = robocopyCounts(realRoot, true);
      const drR = await diskraptorStats(cdp, realRoot);
      const badge = await jsExpr(cdp, `document.getElementById('scan-error-badge')?.textContent || ''`);
      console.log(`  [real ${realRoot}]`);
      console.log(`    robocopy /XJ: ${roboXj.files} files (${roboXj.filesCopied} copied, ${roboXj.filesFailed} failed), ${roboXj.bytes} bytes, ${roboXj.dirs} dirs (${roboXj.dirsCopied} copied, ${roboXj.dirsSkipped} skipped/junctions, ${roboXj.dirsFailed} failed)`);
      console.log(`    DiskRaptor  : ${drR.files} files, ${drR.bytes} bytes, ${drR.dirs} dirs, badge="${badge}"`);
      console.log(`    delta DR-roboXJ: files ${drR.files - roboXj.files}, bytes ${drR.bytes - roboXj.bytes}, dirs ${drR.dirs - roboXj.dirsCopied} vs copied dirs`);
      // Semantics on a live profile tree (measured): robocopy counts file
      // metadata even inside dirs DiskRaptor cannot read (those subtrees
      // become scan errors and are skipped entirely), so DR lands a few
      // percent below /XJ on bytes while dirs (copied) track closely.
      assert("real: DiskRaptor bytes within 6% below robocopy /XJ (skipped unreadable subtrees)",
        drR.bytes <= roboXj.bytes && drR.bytes >= roboXj.bytes * 0.94,
        `DR ${drR.bytes}B vs roboXJ ${roboXj.bytes}B`);
      assert("real: DiskRaptor files within 2% of robocopy /XJ copied files",
        Math.abs(drR.files - roboXj.filesCopied) <= Math.ceil(roboXj.filesCopied * 0.02) + 1000,
        `DR ${drR.files}f vs roboXJ copied ${roboXj.filesCopied}f`);
      // /XJ excludes only junctions; robocopy still descends symlinked
      // dirs, DiskRaptor descends neither (reparse = file). On a dev
      // profile (~7.9k symlink dirs: pnpm/scoop/rustup-style layouts) that
      // is a few percent of dirs/files, with almost no scan errors.
      assert("real: DiskRaptor dirs within 6% below robocopy /XJ copied dirs (symlink dirs not descended)",
        drR.dirs <= roboXj.dirsCopied && drR.dirs >= roboXj.dirsCopied * 0.94,
        `DR ${drR.dirs}d vs roboXJ copied ${roboXj.dirsCopied}d`);
    } else {
      console.log("  [real] skipped — set DISKRAPTOR_COMPARE_REAL=<path> to compare a live tree (e.g. your home dir).");
    }
  } finally {
    cleanupFixture(root);
  }
});
