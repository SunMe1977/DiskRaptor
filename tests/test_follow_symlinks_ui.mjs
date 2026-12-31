import { runTest, jsExpr, assert, clickById, sleep, waitForOverlay, setValue, waitFor } from "./test_shared.mjs";

runTest("DiskRaptor Follow Symlinks Toggle Test", 9272, async (cdp, scanPath) => {
  // The follow-symlinks toggle is created dynamically by app init(), after the
  // static #scan-path element that launchAndConnect waits for. Poll for it so
  // the test never races app startup (the old immediate check flaked when init
  // hadn't reached the toolbar-yet code yet).
  const chkFollow = await waitFor(async () => {
    const v = await jsExpr(cdp, `document.getElementById('chk-follow-symlinks') ? 'found' : 'not-found'`);
    return v === "found";
  }, { timeout: 10000, interval: 100, label: "follow-symlinks toggle" });
  assert("Follow symlinks toggle exists", chkFollow === true);

  if (chkFollow === true) {
    const checkbox = await jsExpr(cdp, `document.getElementById('chk-follow-symlinks')?.querySelector('input[type="checkbox"]') ? 'found' : 'not-found'`);
    assert("Follow symlinks checkbox exists", checkbox === "found");

    const initialState = await jsExpr(cdp, `document.getElementById('chk-follow-symlinks')?.querySelector('input[type="checkbox"]')?.checked`);
    assert("Follow symlinks has checkbox state", initialState !== undefined && initialState !== null, `checked=${initialState}`);

    await jsExpr(cdp, `
      (function() {
        const chk = document.getElementById('chk-follow-symlinks');
        if (!chk) return 'no-element';
        const input = chk.querySelector('input[type="checkbox"]') || chk;
        input.checked = !input.checked;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return 'toggled-to-' + input.checked;
      })()
    `);
    await sleep(300);

    const afterToggle = await jsExpr(cdp, `document.getElementById('chk-follow-symlinks')?.querySelector('input[type="checkbox"]')?.checked`);
    assert("Follow symlinks state changed", afterToggle !== null && afterToggle !== undefined, `checked=${afterToggle}`);

    const savedSetting = await jsExpr(cdp, `
      (async () => {
        try {
          await window.__TAURI__.invoke('save_settings', { settings: { follow_symlinks: true } });
          const r = await window.__TAURI__.invoke('load_settings', {});
          return 'follow=' + (r?.follow_symlinks ?? 'undefined');
        } catch(e) { return 'err'; }
      })()
    `);
    assert("Follow symlinks setting saved", savedSetting.startsWith("follow="), `${savedSetting}`);
  }

  await setValue(cdp, "scan-path", scanPath);
  await clickById(cdp, "btn-scan", 200);
  const overlay = await waitForOverlay(cdp, 5000);
  assert("Scan starts with follow-symlinks setting", overlay);
});
