// Pure-logic unit tests for frontend/format.js (fmtSize, fmtSpeed,
// debounce, escHtml). No Tauri binary, no browser: the module is evaluated
// in a vm sandbox with a minimal window/navigator shim.
//
// Run with: npm run test:format

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const code = readFileSync(new URL("../frontend/format.js", import.meta.url), "utf8");
const sandbox = {
  window: {},
  navigator: { userAgent: "node-test" },
  setTimeout,
  clearTimeout,
  console,
};
vm.runInNewContext(code, sandbox, { filename: "format.js" });
const { window } = sandbox;

let passed = 0;
function eq(actual, expected, label) {
  assert.equal(actual, expected, label);
  passed++;
}

// --- fmtSize ---
eq(window.fmtSize(0), "0 B", "zero");
eq(window.fmtSize(-5), "0 B", "negative clamps to 0 B");
eq(window.fmtSize(NaN), "0 B", "NaN must not render as NaN B");
eq(window.fmtSize(Infinity), "0 B", "Infinity must not render as Infinity PB");
eq(window.fmtSize(512), "512 B", "bytes");
eq(window.fmtSize(1024), "1.00 KB", "KB");
eq(window.fmtSize(1536), "1.50 KB", "fractional KB");
eq(window.fmtSize(1048575), "1.00 MB", "just under 1 MiB promotes, not 1024.00 KB");
eq(window.fmtSize(5 * 1024 * 1024), "5.00 MB", "MB");
eq(window.fmtSize(2 ** 60), "1.00 EB", "EB unit exists");
eq(window.fmtSize(2 ** 64 - 1), "16.00 EB", "u64 max stays in EB");

// --- fmtSpeed ---
eq(window.fmtSpeed(0), "0 B/s", "zero speed");
eq(window.fmtSpeed(NaN), "0 B/s", "NaN speed");
eq(window.fmtSpeed(512), "512 B/s", "integer B/s below 1 KiB/s");
eq(window.fmtSpeed(1536), "1.50 KB/s", "KB/s");
eq(window.fmtSpeed(5 * 1024 * 1024), "5.00 MB/s", "MB/s");
eq(window.fmtSpeed(2 ** 40), "1.00 TB/s", "TB/s unit exists");

// --- escHtml ---
eq(window.escHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;", "escapes &, <, >, \", '");
eq(window.escHtml(42), "42", "non-string coerced");

// --- debounce: this-binding, cancel, flush ---
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const calls = [];
const obj = {
  name: "ctx",
  record: null,
};
obj.record = window.debounce(function (v) {
  calls.push([this && this.name, v]);
}, 10);

obj.record(1);
obj.record(2);
obj.record(3);
await sleep(40);
assert.deepEqual(calls, [["ctx", 3]], "debounce coalesces and preserves caller this");
passed++;

obj.record(4);
obj.record.cancel();
await sleep(40);
assert.deepEqual(calls, [["ctx", 3]], "cancel drops the pending call");
passed++;

obj.record(5);
obj.record.flush();
assert.deepEqual(calls, [["ctx", 3], ["ctx", 5]], "flush invokes immediately");
passed++;

// Flush with nothing pending is a no-op (and must not throw).
obj.record.flush();
assert.deepEqual(calls, [["ctx", 3], ["ctx", 5]], "flush with nothing pending is a no-op");
passed++;

// --- window.DR safe-DOM helpers ---
eq(window.DR.esc("<b>"), "&lt;b&gt;", "DR.esc delegates to escHtml");
{
  let cleared = 0;
  const fake = {
    textContent: "x",
    replaceChildren() { cleared++; this.textContent = ""; },
  };
  window.DR.clear(fake);
  eq(cleared, 1, "DR.clear calls replaceChildren");
  window.DR.clear(null); // must not throw
  passed++;
  window.DR.text(fake, "<script>");
  eq(fake.textContent, "<script>", "DR.text sets textContent verbatim");
  window.DR.text(fake, null);
  eq(fake.textContent, "", "DR.text null clears");
  window.DR.text(null, "ignored"); // must not throw
  passed++;
}

console.log(`test_format_unit: ${passed} checks passed`);
