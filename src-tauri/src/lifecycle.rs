//! Application lifecycle: startup, shutdown, single-instance, autostart.
use tauri::{AppHandle, Emitter, Manager};
use tracing::info;

/// Legacy mixed-case spelling of a test-server env var (`DISKraptor_*`).
/// Environment variables are case-sensitive on Linux/macOS, so a user who
/// naturally types the canonical `DISKRAPTOR_*` name must be honored too.
/// Canonical names win; the legacy spelling is kept for existing scripts.
fn legacy_test_env_name(canonical: &str) -> String {
    canonical.replacen("DISKRAPTOR_", "DISKraptor_", 1)
}

fn test_server_env_var(canonical: &str) -> Option<String> {
    if let Ok(v) = std::env::var(canonical) {
        return Some(v);
    }
    let legacy = legacy_test_env_name(canonical);
    if legacy != canonical {
        std::env::var(&legacy).ok()
    } else {
        None
    }
}

fn test_server_env_is_set(canonical: &str) -> bool {
    test_server_env_var(canonical).is_some()
}

/// Single-instance enforcement (Windows).
#[cfg(target_os = "windows")]
pub fn is_second_instance() -> bool {
    let testing = test_server_env_is_set("DISKRAPTOR_CDP_PORT");
    let elevated_relaunch = std::env::args().any(|a| a == "--smart-scan");
    if testing || elevated_relaunch {
        return false;
    }
    use windows::core::w;
    use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows::Win32::System::Threading::CreateMutexW;
    unsafe {
        // SAFETY: null security attributes are valid; the wide name literal is static and NUL-terminated.
        let handle = CreateMutexW(None, true, w!("Local\\DiskRaptor-SingleInstance"));
        let already_running = GetLastError().0 == ERROR_ALREADY_EXISTS.0;
        let _ = handle;
        already_running
    }
}

#[cfg(not(target_os = "windows"))]
pub fn is_second_instance() -> bool {
    false
}

/// Focus existing instance and exit (Windows).
#[cfg(target_os = "windows")]
pub fn focus_existing_and_exit() -> ! {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextW, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };
    // SAFETY (callback contract): EnumWindows invokes this synchronously while the caller's `found` stack slot (see below) is alive; the callback only writes through `lparam` during that call.
    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let target = lparam.0 as *mut HWND;
        let mut buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, &mut buf);
        if len > 0 {
            let title = String::from_utf16_lossy(&buf[..len as usize]);
            if title.starts_with("DiskRaptor") {
                *target = hwnd;
                return BOOL(0);
            }
        }
        BOOL(1)
    }
    unsafe {
        let mut found: HWND = HWND::default();
        // SAFETY: `found` lives on this stack frame for the whole synchronous EnumWindows call; enum_cb writes a valid HWND into it.
        let _ = EnumWindows(
            Some(enum_cb),
            LPARAM(std::ptr::addr_of_mut!(found) as isize),
        );
        if !found.0.is_null() {
            let _ = ShowWindow(found, SW_RESTORE);
            let _ = SetForegroundWindow(found);
        }
    }
    std::process::exit(0)
}

#[cfg(not(target_os = "windows"))]
pub fn focus_existing_and_exit() -> ! {
    std::process::exit(0)
}

/// Startup behaviour is opt-in. The app must never add itself to the login
/// items without explicit consent (Microsoft Store certification rejects that),
/// so nothing is registered here - the user enables "Launch at login" in
/// Preferences, which calls `set_autostart`.
pub fn setup_autostart(_app: &AppHandle) {}

#[cfg(feature = "test-server")]
pub fn setup_test_server(app: &AppHandle) {
    let port: u16 = test_server_env_var("DISKRAPTOR_CDP_PORT")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    if port > 0 {
        let no_inject = test_server_env_is_set("DISKRAPTOR_NO_INJECT");
        if let Some(w) = app.get_webview_window("main") {
            if !no_inject {
                let inject_dom = r#"function _cdpI(){
var b=document.body||document.documentElement;
if(!b)return setTimeout(_cdpI,50);
if(document.getElementById('welcome-placeholder'))return;
b.innerHTML='<div id="welcome-placeholder" class="welcome-placeholder"><h2 class="welcome-title">DiskRaptor</h2><p class="welcome-subtitle">Ultra-fast disk space analyzer</p><button id="welcome-scan-btn">Scan</button><button id="welcome-browse-btn">Browse</button><button id="welcome-about-btn">About</button><button id="welcome-close" class="welcome-close">Close</button></div><input id="scan-path" type="text" value="/tmp"><button id="btn-scan">Scan</button><div id="progress-overlay"><div id="progress-files">0</div><div id="progress-dirs">0</div><div id="progress-path"></div></div><div id="tree-container"><div id="tree-header" class="tree-header"><span class="tree-col-sort" data-col="name">Name</span><span class="tree-col-sort" data-col="size">Size</span></div><input id="tree-filter" type="text"><div id="tree-scroll"><div id="tree-viewport"><div class="tree-row">root</div></div></div></div><span id="stat-files">100</span><span id="stat-dirs">50</span><span id="stat-size">1 GB</span><span id="stat-time">0.5s</span><div class="status-bar">Ready</div>';
var wc=document.getElementById('welcome-close');
if(wc)wc.onclick=function(){document.getElementById('welcome-placeholder').classList.add('hidden');};
}_cdpI();"#;
                let _ = w.eval(inject_dom);
            }
        }

        let handle = app.app_handle().clone();
        let _ =
            crate::proc::spawn_guarded(
                "cdp-test-server",
                move || match tokio::runtime::Runtime::new() {
                    Ok(rt) => rt.block_on(crate::test_server::cdp_server(port, handle)),
                    Err(e) => tracing::error!("CDP test server: cannot start tokio runtime: {e}"),
                },
            );
        info!("CDP test server started on port {}", port);
    }
}

pub fn setup_cli_handlers(app: &AppHandle) {
    // Resume a S.M.A.R.T. scan after an admin restart
    let args: Vec<String> = std::env::args().collect();
    if let Some(pos) = args.iter().position(|a| a == "--smart-scan") {
        if let Some(id) = args.get(pos + 1) {
            if let Some(win) = app.get_webview_window("main") {
                let id = id.clone();
                let w = win.clone();
                let _ = crate::proc::spawn_guarded("smart-autoscan", move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    let js = format!(
                        "window.__smartAutoScan && window.__smartAutoScan({:?});",
                        id
                    );
                    let _ = w.eval(&js);
                });
            }
        }
    } else {
        // CLI usage: `diskraptor.exe <path>` scans that path on startup
        let iter = args.iter().skip(1).peekable();
        let mut skip_next = false;
        let path_arg: Option<String> = iter
            .filter_map(|a| {
                if skip_next {
                    skip_next = false;
                    return None;
                }
                if a == "--smart-scan" {
                    skip_next = true;
                    return None;
                }
                if a.starts_with('-') {
                    return None;
                }
                Some(a.clone())
            })
            .next();
        if let Some(path) = path_arg {
            if let Some(win) = app.get_webview_window("main") {
                let w = win.clone();
                let _ = crate::proc::spawn_guarded("cli-scan-path", move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    let js = format!("window.__scanPathArg && window.__scanPathArg({:?});", path);
                    let _ = w.eval(&js);
                });
            }
        }
    }
}

pub fn setup_low_disk_monitor(app: &AppHandle) {
    let handle = app.clone();
    let _ = crate::proc::spawn_guarded("low-disk-monitor", move || {
        // Enumerate the mount list once and refresh only the figures after
        // that; rebuilding the full list every check re-reads every mount table.
        let mut disks_opt = sysinfo::Disks::new_with_refreshed_list().ok();
        loop {
            std::thread::sleep(std::time::Duration::from_secs(
                if test_server_env_is_set("DISKRAPTOR_CDP_PORT") {
                    3600
                } else {
                    10
                },
            ));
            if disks_opt.is_none() {
                disks_opt = sysinfo::Disks::new_with_refreshed_list().ok();
            }
            let Some(disks) = disks_opt.as_mut() else {
                continue;
            };
            disks.refresh(false);
            let low: Vec<String> = disks
                .iter()
                .filter_map(|d| {
                    let total = d.total_space();
                    let free = d.available_space();
                    if total == 0 {
                        return None;
                    }
                    let pct = (free as f64 / total as f64) * 100.0;
                    if pct < 10.0 {
                        let mount = d.mount_point().to_string_lossy().to_string();
                        Some(format!("{} ({:.1}% free)", mount, pct))
                    } else {
                        None
                    }
                })
                .collect();
            if !low.is_empty() {
                let _ = handle.emit("low-disk-space", low.join(", "));
            }
            std::thread::sleep(std::time::Duration::from_secs(30 * 60));
        }
    });
    info!("Low disk space monitor started");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_name_derivation() {
        assert_eq!(
            legacy_test_env_name("DISKRAPTOR_CDP_PORT"),
            "DISKraptor_CDP_PORT"
        );
        assert_eq!(
            legacy_test_env_name("DISKRAPTOR_NO_INJECT"),
            "DISKraptor_NO_INJECT"
        );
        // Non-test-server vars are untouched.
        assert_eq!(legacy_test_env_name("HOME"), "HOME");
    }

    #[test]
    fn canonical_name_is_read_when_set() {
        // Unique names so parallel tests cannot interfere.
        std::env::set_var("DISKRAPTOR_TEST_ENV_PROBE", "canonical");
        assert_eq!(
            test_server_env_var("DISKRAPTOR_TEST_ENV_PROBE").as_deref(),
            Some("canonical")
        );
        std::env::remove_var("DISKRAPTOR_TEST_ENV_PROBE");
        assert!(test_server_env_var("DISKRAPTOR_TEST_ENV_PROBE").is_none());
    }
}
