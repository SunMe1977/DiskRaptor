use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime};
use tracing::info;
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::{fmt, prelude::*, EnvFilter};

static LOG_GUARD: OnceLock<WorkerGuard> = OnceLock::new();

pub fn init() -> Result<(), Box<dyn std::error::Error>> {
    let log_dir = dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("diskraptor")
        .join("logs");

    std::fs::create_dir_all(&log_dir)?;
    prune_old_logs(&log_dir);

    let file_appender = tracing_appender::rolling::daily(&log_dir, "diskraptor.log");
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);

    let file_layer = fmt::layer()
        .with_writer(non_blocking)
        .with_ansi(false)
        .json()
        .with_thread_ids(true)
        .with_thread_names(true)
        .with_file(true)
        .with_line_number(true);

    let console_layer = fmt::layer()
        .with_writer(std::io::stdout)
        .with_ansi(cfg!(debug_assertions))
        .with_thread_ids(true)
        .with_thread_names(true);

    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,diskraptor=debug,tauri=warn"));

    tracing_subscriber::registry()
        .with(env_filter)
        .with(file_layer)
        .with(console_layer)
        .init();

    LOG_GUARD.set(guard).ok();

    info!("Logging initialized");
    info!(log_dir = %log_dir.display(), "Log directory");
    Ok(())
}

/// Daily rolling alone never deletes yesterday's files, so an always-on
/// install grows without bound. Retention: drop files older than 14 days,
/// then (oldest first) anything beyond a 100 MB total. Best-effort: failures
/// here must never block startup.
const LOG_MAX_AGE: Duration = Duration::from_secs(14 * 24 * 60 * 60);
const LOG_MAX_TOTAL_BYTES: u64 = 100 * 1024 * 1024;

fn prune_old_logs(dir: &Path) {
    prune_old_logs_with_limits(dir, LOG_MAX_AGE, LOG_MAX_TOTAL_BYTES, SystemTime::now());
}

fn prune_old_logs_with_limits(dir: &Path, max_age: Duration, max_total: u64, now: SystemTime) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    for entry in rd.flatten() {
        let name = entry.file_name();
        if !name.to_string_lossy().starts_with("diskraptor.log") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let modified = meta.modified().unwrap_or(now);
        entries.push((entry.path(), meta.len(), modified));
    }
    // Oldest first so the size cap sacrifices history before recent logs.
    entries.sort_by_key(|e| e.2);
    let mut total: u64 = entries.iter().map(|e| e.1).sum();
    for (path, size, modified) in entries {
        let expired = now
            .duration_since(modified)
            .map(|age| age > max_age)
            .unwrap_or(false);
        if (expired || total > max_total) && std::fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(size);
        }
    }
}

#[macro_export]
macro_rules! log_error {
    ($($arg:tt)*) => {
        error!($($arg)*);
        eprintln!("[ERROR] {}", format_args!($($arg)*));
    };
}

#[macro_export]
macro_rules! log_warn {
    ($($arg:tt)*) => {
        warn!($($arg)*);
        eprintln!("[WARN] {}", format_args!($($arg)*));
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_log_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("diskraptor-log-prune-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp log dir");
        dir
    }

    #[test]
    fn prune_removes_expired_logs_but_keeps_fresh() {
        let dir = temp_log_dir("age");
        let fresh = dir.join("diskraptor.log.2026-12-14");
        let stale = dir.join("diskraptor.log.2026-11-01");
        std::fs::write(&fresh, b"fresh").expect("write fresh");
        std::fs::write(&stale, b"stale").expect("write stale");
        // Simulate "now" 15 days after both files were written: both would be
        // expired by age, so only the size-independent expiry path is checked
        // against a second run with a generous age limit below.
        let later = SystemTime::now() + Duration::from_secs(15 * 24 * 60 * 60);
        prune_old_logs_with_limits(&dir, LOG_MAX_AGE, LOG_MAX_TOTAL_BYTES, later);
        assert!(!stale.exists(), "expired log must be pruned");
        assert!(!fresh.exists(), "all logs are expired at +15d");

        std::fs::write(&fresh, b"fresh").expect("rewrite fresh");
        prune_old_logs_with_limits(&dir, LOG_MAX_AGE, LOG_MAX_TOTAL_BYTES, SystemTime::now());
        assert!(fresh.exists(), "fresh log must survive the sweep");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn prune_enforces_total_size_cap_oldest_first() {
        let dir = temp_log_dir("size");
        let oldest = dir.join("diskraptor.log.2026-12-10");
        let middle = dir.join("diskraptor.log.2026-12-12");
        let newest = dir.join("diskraptor.log.2026-12-14");
        std::fs::write(&oldest, b"aaaa").expect("write oldest");
        std::fs::write(&middle, b"bbbb").expect("write middle");
        std::fs::write(&newest, b"cccc").expect("write newest");
        // 12 bytes total, cap 8: only the oldest file (4 bytes) is dropped.
        prune_old_logs_with_limits(&dir, LOG_MAX_AGE, 8, SystemTime::now());
        assert!(!oldest.exists(), "oldest log sacrificed first");
        assert!(middle.exists() && newest.exists(), "recent logs kept");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
