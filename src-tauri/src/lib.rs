#![allow(linker_messages)]

pub mod apfs;
pub mod browser;
pub mod cmds;
pub mod infatica;
pub mod ipc;
pub mod lifecycle;
pub mod log;
pub mod menu;
pub mod menu_i18n;
pub mod proc;
pub mod scanner;
#[cfg(feature = "ffi")]
pub mod scanner_api;
pub mod smart;
pub mod state;
pub mod streaming;
#[cfg(feature = "test-server")]
pub mod test_server;
pub mod trash;
pub mod tray;
pub mod window;

// Re-export state types at crate root for backward compatibility
pub use state::{AppState, DupState, JsonResult, LiveEntries, ScanResultData, ScanState};
