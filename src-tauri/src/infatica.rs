//! Infatica SDK integration.
//!
//! Loads and controls the Infatica partner SDK: a native library that
//! contributes a small amount of the device's idle bandwidth to a partner
//! network ("to keep this app free"). The SDK library ships with the app
//! bundle, but it is only *started* after the user has explicitly consented
//! (see the frontend consent dialog on first launch), and it can be disabled
//! at any time from Settings.
//!
//! Loading differs by platform:
//! - Windows: the C DLL (`BsLib_x64.dll`) is loaded at runtime via libloading.
//! - macOS: the SDK is a Go dylib (`connectionmanager_universal.dylib`); it is
//!   statically linked (see build.rs) so the Go runtime — and its network
//!   poller — initializes at app startup. A lazy `dlopen` initializes it too
//!   late and it never opens any sockets.
//! - Linux: the OPS SDK (`brigops_sdk`) runs as a separate child process,
//!   launched with `-key=<app key>`; there is no in-process library.

use log::{info, warn};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;

#[cfg(any(target_os = "windows", target_os = "macos"))]
use std::ffi::c_char;
#[cfg(any(target_os = "windows", target_os = "linux"))]
use std::path::PathBuf;
#[cfg(any(target_os = "windows", target_os = "macos"))]
use std::sync::atomic::AtomicPtr;
#[cfg(any(target_os = "windows", target_os = "linux"))]
use std::sync::{Mutex, OnceLock};

/// Case-sensitive partner id supplied by Infatica.
#[cfg(target_os = "windows")]
const PARTNER_ID: &str = "DSKR_win";
#[cfg(target_os = "macos")]
const PARTNER_ID: &str = "DSKR_macOS";

/// Application key for the Linux OPS SDK (BrigOps). Passed as `-key=` when the
/// SDK subprocess is launched.
#[cfg(target_os = "linux")]
const APP_KEY: &str = "GqF0YgWkFUHle9yu";

#[cfg(target_os = "windows")]
/// Loaded native library, kept alive for the whole process lifetime. It is
/// never unloaded: unloading a native SDK that spawns its own threads is
/// unsafe, so `stop()` only invokes the SDK's stop entry point.
static LIBRARY: OnceLock<Mutex<Option<libloading::Library>>> = OnceLock::new();

/// Whether the SDK is currently running.
static RUNNING: AtomicBool = AtomicBool::new(false);

/// The partner id as a stable, NUL-terminated, mutable C string pointer.
/// Leaked once and reused for the process lifetime, matching the SDK's `char*`
/// (non-const) parameter type.
#[cfg(any(target_os = "windows", target_os = "macos"))]
fn partner_id_ptr() -> *mut c_char {
    static ID: AtomicPtr<c_char> = AtomicPtr::new(std::ptr::null_mut());
    let existing = ID.load(Ordering::SeqCst);
    if !existing.is_null() {
        return existing;
    }
    let leaked = std::ffi::CString::new(PARTNER_ID)
        .expect("partner id has no NUL")
        .into_raw();
    match ID.compare_exchange(
        std::ptr::null_mut(),
        leaked,
        Ordering::SeqCst,
        Ordering::SeqCst,
    ) {
        Ok(_) => leaked,
        Err(actual) => {
            // Another thread won the race; free our allocation and use theirs.
            unsafe { drop(std::ffi::CString::from_raw(leaked)) };
            actual
        }
    }
}

/// True on platforms that ship the SDK (Windows, macOS, and Linux).
pub fn is_supported() -> bool {
    cfg!(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "linux"
    ))
}

#[cfg(target_os = "windows")]
fn library() -> &'static Mutex<Option<libloading::Library>> {
    LIBRARY.get_or_init(|| Mutex::new(None))
}

/// Resolve the Windows SDK DLL path next to the current executable.
#[cfg(target_os = "windows")]
fn library_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    // 64-bit process -> BsLib_x64.dll; 32-bit process -> BWPlugin_32.dll.
    let name = if cfg!(target_pointer_width = "64") {
        "BsLib_x64.dll"
    } else {
        "BWPlugin_32.dll"
    };
    let p = dir.join(name);
    if p.exists() {
        return Some(p);
    }
    None
}

/// Load the library once, returning whether it is available.
#[cfg(target_os = "windows")]
fn load_library() -> bool {
    let mut guard = library().lock().unwrap();
    if guard.is_some() {
        return true;
    }
    let Some(path) = library_path() else {
        warn!("infatica: SDK library not found next to the executable");
        return false;
    };
    match unsafe { libloading::Library::new(&path) } {
        Ok(lib) => {
            *guard = Some(lib);
            true
        }
        Err(e) => {
            warn!(
                "infatica: failed to load SDK library {} ({})",
                path.display(),
                e
            );
            false
        }
    }
}

/// The macOS SDK is statically linked, so there is nothing to load at runtime.
#[cfg(target_os = "macos")]
fn load_library() -> bool {
    true
}

/// The Linux OPS SDK runs as a separate child process; nothing to load.
#[cfg(target_os = "linux")]
fn load_library() -> bool {
    true
}

/// Start the SDK with the partner id. Idempotent; returns true if it is (or
/// already was) running.
pub fn start() -> bool {
    if !is_supported() {
        return false;
    }
    if RUNNING.swap(true, Ordering::SeqCst) {
        return true; // already running
    }

    if !load_library() {
        RUNNING.store(false, Ordering::SeqCst);
        return false;
    }

    let ok = call_start();

    if ok {
        info!("infatica: SDK started");
    } else {
        RUNNING.store(false, Ordering::SeqCst);
        warn!("infatica: SDK start failed");
    }
    ok
}

/// Stop the SDK.
pub fn stop() {
    if !is_supported() {
        return;
    }
    if !RUNNING.swap(false, Ordering::SeqCst) {
        return; // not running
    }
    if !load_library() {
        return;
    }
    call_stop();
    info!("infatica: SDK stopped");
}

#[cfg(target_os = "windows")]
fn call_start() -> bool {
    type StartFn = unsafe extern "C" fn(*mut c_char);
    let guard = library().lock().unwrap();
    let Some(lib) = guard.as_ref() else {
        return false;
    };
    let Ok(start) = (unsafe { lib.get::<StartFn>(b"LibInit") }) else {
        return false;
    };
    unsafe { start(partner_id_ptr()) };

    // Diagnostic: the sample logs GetInfo() right after LibInit() so the device
    // can be seen in the partner dashboard.
    type GetInfoFn = unsafe extern "C" fn() -> *mut c_char;
    if let Ok(get_info) = unsafe { lib.get::<GetInfoFn>(b"GetInfo") } {
        let p = unsafe { get_info() };
        if !p.is_null() {
            let s = unsafe { std::ffi::CStr::from_ptr(p) }.to_string_lossy();
            info!("infatica: SDK info: {}", s);
        }
    }
    true
}

#[cfg(target_os = "windows")]
fn call_stop() {
    type StopFn = unsafe extern "C" fn() -> std::ffi::c_int;
    let guard = library().lock().unwrap();
    if let Some(lib) = guard.as_ref() {
        if let Ok(stop) = unsafe { lib.get::<StopFn>(b"LibStop") } {
            unsafe { stop() };
        }
    }
}

#[cfg(target_os = "macos")]
extern "C" {
    fn ConMgrStart(partner_id: *mut c_char);
    fn ConMgrStop();
    fn ConMgrGetId() -> *mut c_char;
    fn ConMgrGetStatus() -> *mut c_char;
    fn ConMgrFreeCString(p: *mut c_char);
}

#[cfg(target_os = "macos")]
fn call_start() -> bool {
    unsafe { ConMgrStart(partner_id_ptr()) };

    // Diagnostic: log the SDK id and status. The returned strings are
    // Go-allocated, so free them via ConMgrFreeCString.
    let id = unsafe { ConMgrGetId() };
    if !id.is_null() {
        let s = unsafe { std::ffi::CStr::from_ptr(id) }.to_string_lossy();
        info!("infatica: SDK id: {}", s);
        unsafe { ConMgrFreeCString(id) };
    }
    let status = unsafe { ConMgrGetStatus() };
    if !status.is_null() {
        let s = unsafe { std::ffi::CStr::from_ptr(status) }.to_string_lossy();
        info!("infatica: SDK status: {}", s);
        unsafe { ConMgrFreeCString(status) };
    }
    start_status_monitor();
    true
}

/// Poll the SDK status every ~20s and log it, so a stuck/transitioning SDK can
/// be observed (e.g. whether it ever leaves the "running" state).
#[cfg(target_os = "macos")]
fn start_status_monitor() {
    let _ = std::thread::Builder::new()
        .name("infatica-status".into())
        .spawn(|| loop {
            std::thread::sleep(std::time::Duration::from_secs(20));
            let p = unsafe { ConMgrGetStatus() };
            if p.is_null() {
                continue;
            }
            let s = unsafe { std::ffi::CStr::from_ptr(p) }
                .to_string_lossy()
                .into_owned();
            unsafe { ConMgrFreeCString(p) };
            info!("infatica: SDK status tick: {}", s);
        });
}

#[cfg(target_os = "macos")]
fn call_stop() {
    unsafe { ConMgrStop() };
}

// -- Linux: the OPS SDK runs as a child process (`brigops_sdk -key=<app key>`).

/// Handle to the spawned SDK process (if any).
#[cfg(target_os = "linux")]
static CHILD: OnceLock<Mutex<Option<std::process::Child>>> = OnceLock::new();

#[cfg(target_os = "linux")]
fn child_slot() -> &'static Mutex<Option<std::process::Child>> {
    CHILD.get_or_init(|| Mutex::new(None))
}

/// Resolve the `brigops_sdk` binary. Tauri places resources next to the
/// executable in dev/AppImage builds, but under `/usr/lib/<productName>/` for
/// DEB/RPM packages.
#[cfg(target_os = "linux")]
fn sdk_binary_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let bin_dir = exe.parent()?;
    let candidates = [
        bin_dir.join("brigops_sdk"), // dev + AppImage
        bin_dir
            .parent()
            .map(|usr| usr.join("lib/DiskRaptor/brigops_sdk"))
            .unwrap_or_default(), // DEB/RPM
    ];
    candidates.into_iter().find(|p| p.exists())
}

#[cfg(target_os = "linux")]
fn call_start() -> bool {
    use std::os::unix::fs::PermissionsExt;
    let Some(bin) = sdk_binary_path() else {
        warn!("infatica: brigops_sdk binary not found next to the executable");
        return false;
    };
    // The binary may have lost its execute bit (e.g. committed from Windows);
    // restore it before spawning so the subprocess can actually launch.
    if let Ok(meta) = std::fs::metadata(&bin) {
        let mode = meta.permissions().mode();
        if mode & 0o111 == 0 {
            let _ = std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755));
        }
    }
    match std::process::Command::new(&bin)
        .arg(format!("-key={}", APP_KEY))
        .spawn()
    {
        Ok(child) => {
            let pid = child.id();
            *child_slot().lock().unwrap() = Some(child);
            info!("infatica: SDK process started (pid {})", pid);
            true
        }
        Err(e) => {
            warn!("infatica: failed to spawn SDK process: {}", e);
            false
        }
    }
}

#[cfg(target_os = "linux")]
fn call_stop() {
    if let Some(mut child) = child_slot().lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn call_start() -> bool {
    false
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn call_stop() {}

/// Read the persisted `infatica_sdk_enabled` flag from the settings file.
fn enabled_in_settings(settings_path: &std::path::Path) -> bool {
    std::fs::read_to_string(settings_path)
        .ok()
        .and_then(|j| serde_json::from_str::<serde_json::Value>(&j).ok())
        .and_then(|v| v.get("infatica_sdk_enabled").and_then(|b| b.as_bool()))
        .unwrap_or(false)
}

/// Persist the `infatica_sdk_enabled` flag (merge + atomic write, mirroring
/// `save_settings`).
fn write_enabled(settings_path: &std::path::Path, enabled: bool) {
    let mut merged = std::fs::read_to_string(settings_path)
        .ok()
        .and_then(|j| serde_json::from_str::<serde_json::Value>(&j).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    if let Some(obj) = merged.as_object_mut() {
        obj.insert(
            "infatica_sdk_enabled".to_string(),
            serde_json::json!(enabled),
        );
        if let Ok(json) = serde_json::to_string_pretty(&merged) {
            if let Some(parent) = settings_path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let tmp = settings_path.with_extension("json.tmp");
            let _ = std::fs::write(&tmp, &json);
            let _ = std::fs::rename(&tmp, settings_path);
        }
    }
}

/// If a previous install's uninstaller left a `.consent-reset` marker in the
/// settings directory (written by the Windows NSIS uninstall hook), clear the
/// persisted `infatica_sdk_enabled` flag so the reinstall asks for consent
/// again. All other settings are preserved. The marker is removed afterwards.
///
/// No-op when the marker is absent (normal launches, Linux/macOS).
pub fn apply_consent_reset_marker(settings_path: &std::path::Path) {
    let Some(dir) = settings_path.parent() else {
        return;
    };
    let marker = dir.join(".consent-reset");
    if !marker.exists() {
        return;
    }
    if let Ok(text) = std::fs::read_to_string(settings_path) {
        if let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(obj) = value.as_object_mut() {
                obj.remove("infatica_sdk_enabled");
                if let Ok(json) = serde_json::to_string_pretty(&value) {
                    let _ = std::fs::write(settings_path, json);
                }
            }
        }
    }
    let _ = std::fs::remove_file(&marker);
}

/// Called at app startup: if the user previously consented, start the SDK.
/// The SDK start happens off the UI thread so a slow/non-responsive native
/// library can never block the window from appearing.
pub fn init_from_settings(app: &tauri::AppHandle) {
    if !is_supported() {
        return;
    }
    let state = app.state::<crate::AppState>();
    let settings_path = state.settings_path.lock().clone();
    if enabled_in_settings(&settings_path) {
        let _ = crate::proc::spawn_guarded("infatica-start", || {
            start();
        });
    }
}

/// Enable/disable the SDK from the frontend (consent dialog + Settings toggle).
#[tauri::command]
pub fn set_infatica_enabled(
    state: tauri::State<crate::AppState>,
    enabled: bool,
) -> crate::JsonResult {
    let settings_path = state.settings_path.lock().clone();
    write_enabled(&settings_path, enabled);
    // Invalidate the load_settings cache so the Settings toggle (and any other
    // reader) reflects the new value immediately instead of the stale cached one.
    *state.settings_cache.lock() = None;

    if enabled {
        let _ = crate::proc::spawn_guarded("infatica-start", || {
            start();
        });
    } else {
        stop();
    }
    crate::JsonResult::ok_empty()
}

/// Report the SDK support/running state to the frontend.
#[tauri::command]
pub fn get_infatica_status() -> crate::JsonResult {
    crate::JsonResult::ok(serde_json::json!({
        "supported": is_supported(),
        "running": RUNNING.load(Ordering::SeqCst),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partner_id_is_platform_appropriate() {
        #[cfg(target_os = "windows")]
        assert_eq!(PARTNER_ID, "DSKR_win");
        #[cfg(target_os = "macos")]
        assert_eq!(PARTNER_ID, "DSKR_macOS");
        // Linux uses APP_KEY instead of a partner id (see linux_app_key_is_set).
    }

    #[test]
    fn is_supported_on_shipped_platforms() {
        assert!(is_supported());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_app_key_is_set() {
        assert!(!APP_KEY.is_empty());
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    #[test]
    fn partner_id_ptr_is_a_valid_c_string() {
        let ptr = partner_id_ptr();
        assert!(!ptr.is_null());
        // SAFETY: partner_id_ptr returns a leaked, NUL-terminated buffer that
        // is valid for the process lifetime.
        let cstr = unsafe { std::ffi::CStr::from_ptr(ptr) };
        assert_eq!(cstr.to_str().unwrap(), PARTNER_ID);
    }

    #[test]
    fn settings_round_trip() {
        let dir =
            std::env::temp_dir().join(format!("diskraptor-infatica-test-{}", std::process::id()));
        let path = dir.join("settings.json");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        // A missing file means the flag is absent -> disabled.
        assert!(!enabled_in_settings(&path));

        // Enable persists.
        write_enabled(&path, true);
        assert!(enabled_in_settings(&path));

        // Disable persists.
        write_enabled(&path, false);
        assert!(!enabled_in_settings(&path));

        // The merge preserves unrelated keys.
        std::fs::write(&path, r#"{"theme": "dark"}"#).unwrap();
        write_enabled(&path, true);
        let raw = std::fs::read_to_string(&path).unwrap();
        let merged: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(merged["theme"], "dark");
        assert_eq!(merged["infatica_sdk_enabled"], true);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn consent_reset_marker_clears_flag_only() {
        let dir =
            std::env::temp_dir().join(format!("diskraptor-reset-test-{}", std::process::id()));
        let path = dir.join("settings.json");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        // No marker -> settings untouched.
        std::fs::write(&path, r#"{"infatica_sdk_enabled": true, "theme": "dark"}"#).unwrap();
        apply_consent_reset_marker(&path);
        assert!(enabled_in_settings(&path));

        // Marker present -> flag removed, other keys preserved, marker deleted.
        let marker = dir.join(".consent-reset");
        std::fs::write(&marker, "").unwrap();
        apply_consent_reset_marker(&path);
        let raw = std::fs::read_to_string(&path).unwrap();
        let value: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert!(value.get("infatica_sdk_enabled").is_none());
        assert_eq!(value["theme"], "dark");
        assert!(!marker.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
