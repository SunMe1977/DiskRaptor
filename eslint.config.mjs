import js from "@eslint/js";
import globals from "globals";

// Formerly warning-only rules, promoted to errors once the codebase reached
// zero messages: regressions (empty catches hiding failures, undefined
// cross-file globals, dead assignments) now fail CI instead of scrolling past.
const STRICT_RULES = {
  "no-empty": "error",
  "no-useless-assignment": "error",
  "no-case-declarations": "error",
  "no-prototype-builtins": "error",
  "no-redeclare": "error",
  "no-useless-escape": "error",
  "no-constant-condition": "error",
  "no-unused-vars": ["error", { args: "none", caughtErrors: "none", vars: "local" }],
  "no-console": "off",
};

// WebView globals used across the app's classic scripts.
const APP_GLOBALS = {
  ...globals.browser,
  QWebChannel: "readonly",
  qt: "readonly",
  GalaxyView: "readonly",
  ChunkLoader: "readonly",
  TreeView: "readonly",
  DiagramRenderer: "readonly",
  StatsPanel: "readonly",
  TopFilesPanel: "readonly",
  DupScanner: "readonly",
  VirtualScroll: "readonly",
};

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/frontend-dist/**",
      "**/frontend/images/**",
    ],
  },
  {
    // App source: classic browser scripts loaded via <script> tags.
    files: [
      "frontend/*.js",
      "frontend/app-modules/**/*.js",
      "frontend/galaxyview/**/*.js",
      "frontend/i18n/*.js",
    ],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script",
      globals: APP_GLOBALS,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...STRICT_RULES,
      "no-undef": "error",
    },
  },
  {
    // Node ESM tooling (tests, build scripts, this config). Linted for
    // visibility; node --check already guards their syntax in CI.
    files: ["tests/**/*.mjs", "scripts/**/*.mjs", "scripts/**/*.js", "eslint.config.mjs"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      ...STRICT_RULES,
      "no-undef": "error",
    },
  },
  {
    // Playwright browser-context tests: page.evaluate() callbacks execute in
    // the page, so window/document/localStorage are genuinely defined there.
    files: ["tests/test_*_mock.mjs", "tests/*.spec.mjs"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      ...js.configs.recommended.rules,
      ...STRICT_RULES,
      "no-undef": "error",
    },
  },
];
