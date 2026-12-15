//! Tauri command domains. Splitting the former monolith into thematic modules
//! keeps ownership, review and testing tractable: file operations + native
//! shell/icon interop (`path_ops`), system/info/update commands (`system`),
//! scan streaming (`scan`), duplicate scanning (`dups`) and settings (`settings`).

#[allow(dead_code)]
#[allow(unused_imports)]
pub(crate) mod apps;
#[allow(unused_imports)]
pub(crate) mod autostart;
#[allow(unused_imports)]
pub(crate) mod dups;
#[allow(unused_imports)]
pub(crate) mod path_ops;
#[allow(unused_imports)]
pub(crate) mod scan;
#[allow(unused_imports)]
pub(crate) mod settings;
#[allow(unused_imports)]
pub(crate) mod system;
#[allow(unused_imports)]
pub(crate) mod tray;

// Re-exports keep the crate-root API (invoke_handler, integration tests,
// sibling modules such as smart/trash/browser) source-compatible after the
// split.
#[allow(unused_imports)]
pub(crate) use dups::{cancel_dup_scan, find_duplicates, get_dup_result, get_dup_stats};
#[cfg(target_os = "windows")]
#[allow(unused_imports)]
pub(crate) use path_ops::native_browser_icon;
#[allow(unused_imports)]
pub(crate) use path_ops::{
    delete_path, delete_permanent, exit_app, get_app_icon, get_file_preview, get_icon,
    open_explorer, open_properties, open_terminal, open_url, sanitize_delete_path,
    validate_system_path,
};
#[allow(unused_imports)]
pub(crate) use scan::{
    cancel_scan, get_children, get_chunk, get_scan_progress, get_scan_result, get_stats,
    release_scan, start_scan,
};
#[allow(unused_imports)]
pub(crate) use settings::{load_settings, save_settings};
#[cfg(not(target_os = "windows"))]
#[allow(unused_imports)]
pub(crate) use system::run_output;
#[allow(unused_imports)]
pub(crate) use system::{
    check_admin_needed, check_app_updates, check_for_updates, classify_download, get_app_data_dir,
    get_app_info, get_app_version, get_dir_stats, get_home_dir, get_memory_info,
    get_process_memory, get_tauri_api_version, get_trash_path, get_volume_stats, in_mac_sandbox,
    install_update, is_sandboxed, kill_process, list_downloads_candidates, list_drives,
    list_installed_apps, list_processes, list_volumes_via_sysinfo, optimize_memory,
    parse_system_profiler_disks, pick_directory, request_permissions, restart_as_admin,
    run_app_update, uninstall_app,
};
#[allow(unused_imports)]
pub(crate) use tray::{get_tray_enabled, set_tray_enabled};
