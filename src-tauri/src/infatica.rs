//! Infatica SDK integration.
//!
//! Loads and controls the Infatica partner SDK: a native library that
//! contributes a small amount of the device's idle bandwidth to a partner
//! network ("to keep this app free"). The SDK library ships with the app
//! bundle, but it is only *started* after the user has explicitly consented
//! (see the frontend consent dialog on first launch), and it can be disabled
//! at any time from Settings.

use std::ffi::c_char;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicPtr, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::Manager;
use tracing::{info, warn};

/// Case-sensitive partner id supplied by Infatica.
#[cfg(target_os = "windows")]
const PARTNER_ID: &str = "DSKR_win";
#[cfg(target_os = "macos")]
const PARTNER_ID: &str = "DSKR_macOS";
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
const PARTNER_ID: &str = "";

/// Loaded native library, kept alive for the whole process lifetime. It is
/// never unloaded: unloading a native SDK that spawns its own threads is
/// unsafe, so `stop()` only invokes the SDK's stop entry point.
static LIBRARY: OnceLock<Mutex<Option<libloading::Library>>> = OnceLock::new();

/// Whether the SDK is currently running.
static RUNNING: AtomicBool = AtomicBool::new(false);

/// The partner id as a stable, NUL-terminated, mutable C string pointer.
/// Leaked once and reused for the process lifetime, matching the SDK's `char*`
/// (non-const) parameter type.
fn partner_id_ptr() -> *mut c_char {
    static ID: AtomicPtr<c_char> = AtomicPtr::new(std::ptr::null_mut());
    let existing = ID.load(Ordering::SeqCst);
    if !existing.is_null() {
        return existing;
    }
    let leaked = std::ffi::CString::new(PARTNER_ID)
        .expect("partner id has no NUL")
        .into_raw();
    match ID.compare_exchange(std::ptr::null_mut(), leaked, Ordering::SeqCst, Ordering::SeqCst) {
        Ok(_) => leaked,
        Err(actual) => {
            // Another thread won the race; free our allocation and use theirs.
            unsafe { drop(std::ffi::CString::from_raw(leaked)) };
            actual
        }
    }
}

/// True on platforms that ship the SDK (Windows and macOS).
pub fn is_supported() -> bool {
    !PARTNER_ID.is_empty()
}

fn library() -> &'static Mutex<Option<libloading::Library>> {
    LIBRARY.get_or_init(|| Mutex::new(None))
}

/// Resolve the SDK library path next to the current executable (dev builds) or
/// inside the app bundle (macOS Frameworks/Resources).
fn library_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;

    #[cfg(target_os = "windows")]
    {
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
    }

    #[cfg(target_os = "macos")]
    {
        const NAME: &str = "connectionmanager_universal.dylib";
        let next = dir.join(NAME);
        if next.exists() {
            return Some(next);
        }
        if let Some(contents) = dir.parent() {
            for sub in ["Resources", "Frameworks"] {
                let p = contents.join(sub).join(NAME);
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }

    let _ = dir;
    None
}

/// Load the library once, returning whether it is available.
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
            warn!(path = %path.display(), error = %e, "infatica: failed to load SDK library");
            false
        }
    }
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

    let ok = {
        let guard = library().lock().unwrap();
        let lib = guard.as_ref().expect("library loaded");
        call_start(lib)
    };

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
    let guard = library().lock().unwrap();
    if let Some(lib) = guard.as_ref() {
        call_stop(lib);
        info!("infatica: SDK stopped");
    }
}

#[cfg(target_os = "windows")]
fn call_start(lib: &libloading::Library) -> bool {
    type StartFn = unsafe extern "C" fn(*mut c_char);
    let Ok(start) = (unsafe { lib.get::<StartFn>(b"LibInit") }) else {
        return false;
    };
    unsafe { start(partner_id_ptr()) };
    true
}

#[cfg(target_os = "windows")]
fn call_stop(lib: &libloading::Library) {
    type StopFn = unsafe extern "C" fn() -> std::ffi::c_int;
    if let Ok(stop) = unsafe { lib.get::<StopFn>(b"LibStop") } {
        unsafe { stop() };
    }
}

#[cfg(target_os = "macos")]
fn call_start(lib: &libloading::Library) -> bool {
    type StartFn = unsafe extern "C" fn(*mut c_char);
    let Ok(start) = (unsafe { lib.get::<StartFn>(b"ConMgrStart") }) else {
        return false;
    };
    unsafe { start(partner_id_ptr()) };
    true
}

#[cfg(target_os = "macos")]
fn call_stop(lib: &libloading::Library) {
    type StopFn = unsafe extern "C" fn();
    if let Ok(stop) = unsafe { lib.get::<StopFn>(b"ConMgrStop") } {
        unsafe { stop() };
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn call_start(_lib: &libloading::Library) -> bool {
    false
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn call_stop(_lib: &libloading::Library) {}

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
pub fn set_infatica_enabled(state: tauri::State<crate::AppState>, enabled: bool) -> crate::JsonResult {
    let settings_path = state.settings_path.lock().clone();
    write_enabled(&settings_path, enabled);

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
