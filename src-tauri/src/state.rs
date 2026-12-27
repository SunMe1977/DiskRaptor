//! Shared application state types.
use crate::scanner;
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::Arc;
use std::time::Instant;

/// Keeps the system-tray icon alive for the app's lifetime.
#[allow(dead_code)]
pub struct Tray {
    pub _tray: tauri::tray::TrayIcon,
}

pub type LiveEntries = std::sync::Arc<parking_lot::Mutex<std::collections::VecDeque<String>>>;

#[allow(dead_code)]
pub struct ScanState {
    pub result: Mutex<Option<ScanResultData>>,
    pub files_found: AtomicU64,
    pub dirs_found: AtomicU64,
    pub bytes_found: AtomicU64,
    pub current_dir: Mutex<String>,
    pub start_time: Mutex<Instant>,
    pub running: AtomicBool,
    pub cancelled: AtomicBool,
    pub cancel_flag: Mutex<Option<Arc<AtomicBool>>>,
    pub errors: Mutex<Vec<String>>,
    /// The scan id currently active (or last started). Responses/events are
    /// only valid while they match this id.
    pub active_scan_id: AtomicU64,
    pub live_entries: Mutex<Option<LiveEntries>>,
    /// Serialized `get_scan_result` payload cached once per scan (keyed by scan
    /// id) so repeated IPC calls don't rebuild the whole JSON every time.
    pub cached_result: Mutex<Option<(u64, serde_json::Value)>>,
}

impl Default for ScanState {
    fn default() -> Self {
        Self {
            result: Mutex::new(None),
            files_found: AtomicU64::new(0),
            dirs_found: AtomicU64::new(0),
            bytes_found: AtomicU64::new(0),
            current_dir: Mutex::new(String::new()),
            start_time: Mutex::new(Instant::now()),
            running: AtomicBool::new(false),
            cancelled: AtomicBool::new(false),
            cancel_flag: Mutex::new(None),
            errors: Mutex::new(Vec::new()),
            active_scan_id: AtomicU64::new(0),
            live_entries: Mutex::new(None),
            cached_result: Mutex::new(None),
        }
    }
}

// -- Duplicate scanner state ------------------------------------------------

#[derive(Default)]
pub struct DupState {
    pub running: AtomicBool,
    pub cancelled: AtomicBool,
    pub phase: AtomicU64,
    pub files_scanned: AtomicU64,
    pub current_file: Mutex<String>,
    pub groups: Mutex<Vec<serde_json::Value>>,
    pub wasted_bytes: Mutex<u64>,
}

impl DupState {
    /// Max number of duplicate groups to keep in memory before evicting oldest.
    pub const MAX_GROUPS: usize = 10_000;
}

// -- App managed state ------------------------------------------------------

pub struct AppState {
    pub scan: ScanState,
    pub dup: DupState,
    pub settings_path: Mutex<std::path::PathBuf>,
    /// Monotonic scan id counter so `start_scan` can hand back a real `scan_id`.
    pub scan_counter: AtomicU64,
    #[allow(dead_code)] // used on Linux for pkexec caching
    pub smart_cache: Mutex<std::collections::HashMap<String, (std::time::Instant, JsonResult)>>,
    /// Last scanned path (used by the tray "Open last scan" item).
    pub last_scan_path: Mutex<Option<String>>,
    /// Resolved UI locale code ("en", "de", …) used to localize native menus.
    pub locale: Mutex<String>,
    /// Translated labels for native (tray / window) menus, sent from the webview.
    pub menu_strings: Mutex<std::collections::HashMap<String, String>>,
    /// Cached `load_settings` result with TTL, avoids repeated file reads + JSON parse.
    pub settings_cache: Mutex<Option<(std::time::Instant, serde_json::Value)>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            scan: ScanState::default(),
            dup: DupState::default(),
            settings_path: Mutex::new(std::path::PathBuf::new()),
            scan_counter: AtomicU64::new(0),
            smart_cache: Mutex::new(std::collections::HashMap::new()),
            last_scan_path: Mutex::new(None),
            locale: Mutex::new("en".to_string()),
            menu_strings: Mutex::new(std::collections::HashMap::new()),
            settings_cache: Mutex::new(None),
        }
    }
}

// -- Helper types -----------------------------------------------------------

#[derive(Serialize, Clone, Debug)]
#[must_use]
pub struct JsonResult {
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl JsonResult {
    pub fn ok(data: serde_json::Value) -> Self {
        Self {
            success: true,
            data: Some(data),
            error: None,
        }
    }
    pub fn ok_empty() -> Self {
        Self {
            success: true,
            data: None,
            error: None,
        }
    }
    pub fn err(msg: impl Into<String>) -> Self {
        Self {
            success: false,
            data: None,
            error: Some(msg.into()),
        }
    }
    /// Extract the inner data payload, or an empty object on error/empty.
    pub fn into_data(self) -> serde_json::Value {
        self.data.unwrap_or_else(|| serde_json::json!({}))
    }
}

/// Unified error type for all DiskRaptor operations.
/// Provides structured error information for diagnostics and user-facing messages.
#[derive(Debug, thiserror::Error)]
pub enum DiskRaptorError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Path validation failed: {0}")]
    PathValidation(String),

    #[error("Path traversal attempt detected: {0}")]
    PathTraversal(String),

    #[error("Protected path: {0}")]
    ProtectedPath(String),

    #[error("Filesystem root or home directory refused: {0}")]
    RefusedRoot(String),

    #[error("TOCTOU race detected: {0}")]
    ToctouRace(String),

    #[error("Trash operation failed: {0}")]
    TrashFailed(String),

    #[error("Permanent delete failed: {0}")]
    DeleteFailed(String),

    #[error("Scan already running")]
    #[allow(dead_code)]
    ScanAlreadyRunning,

    #[error("Scan not found: {0}")]
    #[allow(dead_code)]
    ScanNotFound(u64),

    #[error("Scan timeout: {0}")]
    #[allow(dead_code)]
    ScanTimeout(String),

    #[error("Scan cancelled")]
    #[allow(dead_code)]
    ScanCancelled,

    #[error("Scan thread failed to start")]
    #[allow(dead_code)]
    ScanThreadStartFailed,

    #[error("Memory pressure: {0}")]
    #[allow(dead_code)]
    MemoryPressure(String),

    #[error("File too large for operation: {0} bytes (limit: {1} bytes)")]
    #[allow(dead_code)]
    FileTooLarge(u64, u64),

    #[error("Invalid input: {0}")]
    InvalidInput(String),

    #[error("Serialization error: {0}")]
    Serialization(#[from] serde_json::Error),

    #[error("Tauri error: {0}")]
    Tauri(#[from] tauri::Error),

    #[error("Join error: {0}")]
    Join(#[from] tokio::task::JoinError),

    #[error("Walkdir error: {0}")]
    Walkdir(#[from] walkdir::Error),

    #[error("JWalk error: {0}")]
    JWalk(#[from] jwalk::Error),

    #[error("Configuration error: {0}")]
    #[allow(dead_code)]
    Config(String),

    #[error("Unsupported operation: {0}")]
    #[allow(dead_code)]
    Unsupported(String),
}

impl DiskRaptorError {
    /// Convert to a user-friendly error message for the frontend.
    pub fn user_message(&self) -> String {
        match self {
            Self::PathValidation(msg) => format!("Invalid path: {}", msg),
            Self::PathTraversal(msg) => format!("Security error: {}", msg),
            Self::ProtectedPath(msg) => format!("Protected folder: {}", msg),
            Self::RefusedRoot(msg) => format!("Operation refused: {}", msg),
            Self::ToctouRace(msg) => format!("File changed during operation: {}", msg),
            Self::TrashFailed(msg) => format!("Could not move to trash: {}", msg),
            Self::DeleteFailed(msg) => format!("Could not delete: {}", msg),
            Self::ScanAlreadyRunning => "A scan is already in progress".into(),
            Self::ScanNotFound(id) => format!("Scan {} not found", id),
            Self::ScanTimeout(msg) => format!("Scan timed out: {}", msg),
            Self::ScanCancelled => "Scan was cancelled".into(),
            Self::ScanThreadStartFailed => "Failed to start scan thread".into(),
            Self::MemoryPressure(msg) => format!("Memory pressure: {}", msg),
            Self::FileTooLarge(size, limit) => format!(
                "File too large ({} bytes, limit: {} bytes)",
                format_size(*size),
                format_size(*limit)
            ),
            Self::InvalidInput(msg) => format!("Invalid input: {}", msg),
            Self::Io(e) => format!("I/O error: {}", e),
            Self::Serialization(e) => format!("Data error: {}", e),
            Self::Tauri(e) => format!("Application error: {}", e),
            Self::Join(e) => format!("Thread error: {}", e),
            Self::Walkdir(e) => format!("Scan error: {}", e),
            Self::JWalk(e) => format!("Scan error: {}", e),
            Self::Config(msg) => format!("Configuration error: {}", msg),
            Self::Unsupported(msg) => format!("Unsupported operation: {}", msg),
        }
    }
}

/// Convert any error to JsonResult using DiskRaptorError's user message.
#[allow(dead_code)]
pub trait ToJsonResult<T> {
    fn to_json_result(self) -> JsonResult;
}

impl<T, E> ToJsonResult<T> for Result<T, E>
where
    T: serde::Serialize,
    E: Into<DiskRaptorError>,
{
    fn to_json_result(self) -> JsonResult {
        match self {
            Ok(data) => JsonResult::ok(serde_json::to_value(data).unwrap_or_default()),
            Err(e) => {
                let disk_error: DiskRaptorError = e.into();
                JsonResult::err(disk_error.user_message())
            }
        }
    }
}

/// Format bytes as human-readable string.
fn format_size(bytes: u64) -> String {
    const UNITS: &[&str] = &["B", "KB", "MB", "GB", "TB"];
    let mut size = bytes as f64;
    let mut unit = 0;
    while size >= 1024.0 && unit < UNITS.len() - 1 {
        size /= 1024.0;
        unit += 1;
    }
    format!("{:.1} {}", size, UNITS[unit])
}

#[allow(dead_code)]
pub struct ScanResultData {
    pub arena: scanner::tree::TreeNodeArena,
    pub stats: scanner::tree::ScanStats,
    pub scan_time_ms: u64,
    pub errors: Vec<String>,
    pub termination: scanner::walker::ScanTermination,
    /// Absolute path that was scanned; used to build real paths for insights /
    /// tree-search results (arena nodes only store relative names).
    pub root_path: String,
    /// Precomputed "plain-language" insight payload (#4) attached to stats.
    pub insights: serde_json::Value,
}
