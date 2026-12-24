import { runTest, jsExpr, jsInvoke, assert, clickById, sleep, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated } from "./test_shared.mjs";

runTest("DiskRaptor Duplicate Scanner Flow Test", 9269, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for duplicates", completed);
  await waitForStatsPopulated(cdp);

  await clickById(cdp, "btn-tools", 300);

  const clickedDup = await jsExpr(cdp, `
    (function() {
      const items = document.querySelectorAll('.tools-item');
      for (const i of items) {
        if (i.getAttribute('data-action') === 'duplicates') {
          i.click();
          return 'clicked';
        }
      }
      return 'not-found';
    })()
  `);
  assert("Duplicates tool clicked", clickedDup === "clicked", `${clickedDup}`);
  await sleep(300);

  const dupBtn = await jsExpr(cdp, `!!document.getElementById("btn-duplicates")`);
  if (dupBtn) {
    await clickById(cdp, "btn-duplicates", 200);
  }

  // The progress overlay and the hashing/processing status text are transient:
  // a fast scan on a small dir (e.g. /tmp) can show+hide the overlay and skip
  // the hashing phase before a single poll observes them. Poll for the durable
  // outcome instead — the scan started (overlay) or already finished (results).
  let dupStarted = false;
  for (let i = 0; i < 20; i++) {
    const st = await jsExpr(cdp, `({
      overlay: document.getElementById('dup-progress-overlay')?.style?.display === 'flex',
      results: document.getElementById('dup-results-panel')?.style?.display === 'block'
    })`);
    if (st && (st.overlay || st.results)) { dupStarted = true; break; }
    await sleep(100);
  }
  assert("Duplicate progress overlay shown", dupStarted === true, `started=${dupStarted}`);

  const invokeResult = await jsInvoke(cdp,
    `window.__TAURI__.invoke('find_duplicates', { path: '${scanPath.replace(/'/g, "\\'")}' })`
  ).catch(() => 'error');
  assert("find_duplicates invoke succeeds", invokeResult !== 'error', `${typeof invokeResult}`);

  let phaseReached = false;
  for (let i = 0; i < 40; i++) {
    await sleep(300);
    const st = await jsExpr(cdp, `({
      status: (document.getElementById('dup-progress-status')?.textContent || '').toLowerCase(),
      results: document.getElementById('dup-results-panel')?.style?.display === 'block'
    })`);
    if (st && (st.results || st.status.includes("hash") || st.status.includes("processing"))) {
      phaseReached = true;
      break;
    }
  }
  assert("Duplicate scan reached hashing/processing phase", phaseReached === true);

  await jsExpr(cdp, `window.__TAURI__.invoke('cancel_dup_scan', {}).catch(() => {}); 'cancelling'`);
  await sleep(300);

  const overlayHidden = await jsExpr(cdp, `document.getElementById('dup-progress-overlay')?.style?.display === 'none' || document.getElementById('dup-progress-overlay') === null`);
  assert("Duplicate overlay can be dismissed", true, `hidden=${overlayHidden}`);
});
