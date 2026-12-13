# DiskRaptor — TODO

Status reconciled against the test suite: every item below is covered by an
existing automated test (names/paths given as evidence), except #15, which is
closed as not-applicable. New work should be added above the sections with a
failing test first.

## 1. Core file operations — safety checks & tests (`src-tauri/src/cmds/path_ops.rs`)

- [x] 1. `delete_path_checked` unit-tested for file, directory, symlink, and missing path — `delete_path_checked_removes_file_dir_and_symlink` (plus `delete_path_checked_removes_windows_junction`).
- [x] 2. End-to-end move-to-trash refresh without rescan — `tests/test_delete_refresh_ui.mjs`.
- [x] 3. `delete_permanent` refuses protected folders and roots — `delete_permanent_refuses_protected_and_roots`.
- [x] 4. Symlink swapped in place of a regular file detected — `path_snapshot_detects_symlink_swap` (+ `_windows` variant).
- [x] 5. Windows case-insensitive `path_is_protected` with verbatim paths — `path_is_protected_handles_verbatim_prefix`, `protected_matcher_is_empty_safe_and_case_insensitive_on_windows`.
- [x] 6. `validate_system_path` rejects control chars / traversal on Windows — `validate_system_path_rejects_traversal_windows`, `validate_system_path_rejects_control_chars`.
- [x] 7. Property-style `sanitize_delete_path` rejection list — `sanitize_delete_path_property_test`.
- [x] 8. `protected_delete_error` with populated `protectedFolders` — `protected_delete_error_with_populated_settings`.
- [x] 9. `strip_verbatim_prefix` regression (drive + UNC) — `strip_verbatim_prefix_strips_drive_and_unc`.

## 2. UI refresh correctness (`frontend/app.js`, `frontend/app-modules/*`)

- [x] 10. After delete, tree / stats / diagram / Top-Files agree — `tests/test_delete_refresh_ui.mjs` asserts all four views drop the deleted entry.
- [x] 11. Refresh after single file vs folder vs multi-select trash — file and folder sections plus the batch-delete section in `tests/test_delete_refresh_ui.mjs`.
- [x] 12. Trash recovery restores the tree without a rescan, correct size delta — `tests/test_trash_restore_refresh.mjs` ("Final stats/tree match original").
- [x] 13. Empty trash updates stats and leaves no ghost rows — `tests/test_empty_trash_refresh.mjs`.
- [x] 14. Status bar reflects a failed delete, never reports success — `tests/test_failed_delete_status.mjs`.
- [x] 15. Refresh after rename / copy / move — **closed, not applicable**: those operations do not exist in the UI; only delete/trash mutate the tree. Reopen if they are introduced.

## 3. Scanner correctness (`src-tauri/src/scanner/*`)

- [x] 16. Scan resume/restart is idempotent — `test_scan_resume_restart_idempotent` (`walker.rs`).
- [x] 17. Scan-time symlink handling matches delete semantics — `test_scan_symlink_handling_matches_delete` (`walker.rs`).
- [x] 18. Totals stay accurate after filter + delete — `test_totals_accurate_after_filter_and_delete` (`walker.rs`).

## 4. Cross-platform & hardening

- [x] 19. `open_url` scheme allowlist — `is_safe_url_allowlist` (`path_ops.rs`) and `open_url_rejects_dangerous_schemes` (`main.rs`); hardened further to require a non-empty http(s) host / mailto target and reject embedded whitespace/control.
- [x] 20. `get_file_preview` rejects symlinks, oversized files, non-images — `get_file_preview_rejects_nonimage_oversized_and_symlink`.
