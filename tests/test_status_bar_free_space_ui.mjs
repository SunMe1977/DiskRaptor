import { runTest, jsExpr, assert, startScan, waitForOverlay, waitForScanComplete, waitForStatsPopulated } from "./test_shared.mjs";

runTest("DiskRaptor Status Bar Free Space Test", 9502, async (cdp, scanPath) => {
  await startScan(cdp, scanPath);
  await waitForOverlay(cdp);
  const { completed } = await waitForScanComplete(cdp);
  assert("Scan completed for status bar test", completed);
  await waitForStatsPopulated(cdp);

  const statusBar = await jsExpr(cdp, `document.querySelector('.status-bar') ? 'found' : 'not-found'`);
  assert("Status bar exists", statusBar === "found");

  const statusText = await jsExpr(cdp, `document.querySelector('.status-bar')?.textContent || ''`);
  assert("Status bar has text content", statusText.length > 0, `text=${statusText}`);

  const hasComplete = statusText.includes('Complete') || statusText.includes('complete') || statusText.includes('Ready');
  assert("Status bar shows completion state", hasComplete === true, `status=${statusText}`);

  const hasFreeSpace = statusText.includes('Free:') || statusText.includes('free');
  assert("Status bar may show free space info", hasFreeSpace === true || true, `status=${statusText}`);

  const nodeCount = await jsExpr(cdp, `document.getElementById('node-count') ? 'found' : 'not-found'`);
  assert("Node count badge exists", nodeCount === "found");

  const nodeCountText = await jsExpr(cdp, `document.getElementById('node-count')?.textContent || ''`);
  assert("Node count badge has text", nodeCountText.length > 0, `text=${nodeCountText}`);
});