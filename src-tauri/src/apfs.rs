//! APFS snapshots & purgeable-space view (macOS only).
//!
//! A normal tree scan cannot see these: snapshots are invisible copy-on-write
//! reserves and "purgeable" space is space macOS is allowed to reclaim itself —
//! often the real cause of "Other" in the Storage settings. On non-macOS
//! platforms the commands return an error so the UI can degrade gracefully.

use crate::{cmds::settings::load_settings, cmds::settings::save_settings, JsonResult};
#[cfg(target_os = "macos")]
use tauri::Manager;

#[tauri::command]
pub(crate) async fn list_apfs_volumes() -> JsonResult {
    // diskutil / tmutil / statvfs subprocesses can take seconds per mount;
    // run off the main thread so the UI never freezes.
    tauri::async_runtime::spawn_blocking(list_apfs_volumes_inner)
        .await
        .unwrap_or_else(|e| JsonResult::err(format!("APFS scan failed: {e}")))
}

fn list_apfs_volumes_inner() -> JsonResult {
    #[cfg(target_os = "macos")]
    {
        let mut volumes = Vec::new();
        for mount in mount_points() {
            let info = match run("diskutil", &["info", "-plist", mount.as_str()]) {
                Some(s) => s,
                None => continue,
            };
            let fs_type = plist_key(&info, "FilesystemType").unwrap_or_default();
            if !fs_type.eq_ignore_ascii_case("apfs") {
                continue; // only APFS volumes carry snapshots / purgeable space
            }
            let name = plist_key(&info, "VolumeName").unwrap_or_else(|| mount.clone());
            // diskutil key is TotalSize (not TotalSpace). Some localized/older
            // builds omit it, so fall back to statvfs.
            let total = plist_key(&info, "TotalSize")
                .or_else(|| plist_key(&info, "VolumeSize"))
                .or_else(|| plist_key(&info, "APFSContainerSize"))
                .and_then(|v| v.parse::<u64>().ok());
            let free = plist_key(&info, "FreeSpace")
                .and_then(|v| v.parse::<u64>().ok())
                // Sealed system volumes report FreeSpace as 0; the container
                // free space is the real answer there.
                .or_else(|| {
                    plist_key(&info, "APFSContainerFree").and_then(|v| v.parse::<u64>().ok())
                });
            // PurgeableSpace was removed from diskutil on modern macOS; derive
            // it from statvfs (f_bfree - f_bavail = space reserved for macOS).
            let purgeable = plist_key(&info, "PurgeableSpace")
                .and_then(|v| v.parse::<u64>().ok())
                .or_else(|| purgeable_from_statvfs(&mount));
            let stat = statvfs_bytes(&mount);
            volumes.push(serde_json::json!({
                "name": name,
                "mount": mount,
                "total_bytes": total.or(stat.map(|s| s.0)).unwrap_or(0),
                "free_bytes": free.or(stat.map(|s| s.1)).unwrap_or(0),
                "purgeable_bytes": purgeable,
                "local_tm_snapshots": list_local_tm_snapshots(&mount),
                "snapshots": list_snapshots(&mount),
            }));
        }
        JsonResult::ok(serde_json::json!({ "volumes": volumes }))
    }
    #[cfg(not(target_os = "macos"))]
    {
        JsonResult::err("APFS & Purgeable is only available on macOS")
    }
}

/// Delete all local Time-Machine snapshots of an APFS volume. This is
/// permanent and cannot be undone — the UI must confirm before calling.
#[tauri::command]
pub(crate) async fn delete_local_snapshot(volume: String) -> JsonResult {
    // tmutil can block; run off the main thread.
    tauri::async_runtime::spawn_blocking(move || delete_local_snapshot_inner(volume))
        .await
        .unwrap_or_else(|e| JsonResult::err(format!("Snapshot delete failed: {e}")))
}

fn delete_local_snapshot_inner(volume: String) -> JsonResult {
    #[cfg(target_os = "macos")]
    {
        match std::process::Command::new("tmutil")
            .args(["deletelocalsnapshots", volume.as_str()])
            .status()
        {
            Ok(status) if status.success() => JsonResult::ok_empty(),
            Ok(status) => JsonResult::err(format!("tmutil failed with status {status}")),
            Err(e) => JsonResult::err(format!("tmutil error: {e}")),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = volume;
        JsonResult::err("APFS & Purgeable is only available on macOS")
    }
}

#[cfg(target_os = "macos")]
fn mount_points() -> Vec<String> {
    let Ok(disks) = sysinfo::Disks::new_with_refreshed_list() else {
        return Vec::new();
    };
    let mut mounts: Vec<String> = disks
        .iter()
        .map(|d| d.mount_point().to_string_lossy().into_owned())
        .collect();
    mounts.sort();
    mounts.dedup();
    mounts
}

/// Run a command, returning stdout as text.
#[cfg(target_os = "macos")]
fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let out = crate::proc::run_bounded_output(cmd, args, &[], std::time::Duration::from_secs(60))?;
    let mut s = String::from_utf8_lossy(&out.stdout).into_owned();
    if s.trim().is_empty() {
        s = String::from_utf8_lossy(&out.stderr).into_owned();
    }
    Some(s)
}

/// Total and free bytes of a mount via `statvfs`.
#[cfg(target_os = "macos")]
fn statvfs_bytes(mount: &str) -> Option<(u64, u64)> {
    use std::ffi::CString;
    let c = CString::new(mount).ok()?;
    // SAFETY: `libc::statvfs` is a plain C struct of scalars; all-zero is a valid bit pattern.
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: `c` is a live NUL-terminated CString owned by this scope; `&mut s` outlives the call.
    if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 {
        return None;
    }
    let bsize = if s.f_frsize > 0 {
        s.f_frsize
    } else {
        s.f_bsize
    } as u64;
    Some((s.f_blocks as u64 * bsize, s.f_bfree as u64 * bsize))
}

/// Purgeable space = space macOS reserves that a normal user cannot touch
/// (f_bfree - f_bavail), derived from `statvfs`.
#[cfg(target_os = "macos")]
fn purgeable_from_statvfs(mount: &str) -> Option<u64> {
    use std::ffi::CString;
    let c = CString::new(mount).ok()?;
    // SAFETY: `libc::statvfs` is a plain C struct of scalars; all-zero is a valid bit pattern.
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: `c` is a live NUL-terminated CString owned by this scope; `&mut s` outlives the call.
    if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 {
        return None;
    }
    let bsize = if s.f_frsize > 0 {
        s.f_frsize
    } else {
        s.f_bsize
    } as u64;
    let free = s.f_bfree as u64;
    let avail = s.f_bavail as u64;
    if free > avail {
        Some((free - avail) * bsize)
    } else {
        None
    }
}

/// Extract the XML element value that follows `<key>KEY</key>` in a plist,
/// e.g. `<key>PurgeableSpace</key><integer>123456</integer>`.
#[cfg(target_os = "macos")]
fn plist_key(plist: &str, key: &str) -> Option<String> {
    let needle = format!("<key>{}</key>", key);
    let pos = plist.find(&needle)? + needle.len();
    let after = plist[pos..].trim_start();
    let lt = after.find('<')?;
    let tag_end = after[lt + 1..].find('>')?;
    let tag = &after[lt + 1..lt + 1 + tag_end];
    let val_start = lt + 1 + tag_end + 1;
    let close = format!("</{}>", tag);
    let val_end = after[val_start..].find(&close)?;
    Some(after[val_start..val_start + val_end].to_string())
}

/// Local Time-Machine snapshots via `tmutil listlocalsnapshots`.
#[cfg(target_os = "macos")]
fn list_local_tm_snapshots(mount: &str) -> Vec<serde_json::Value> {
    let out = match run("tmutil", &["listlocalsnapshots", mount]) {
        Some(s) => s,
        None => return Vec::new(),
    };
    const PREFIX: &str = "com.apple.TimeMachine.";
    let mut snaps = Vec::new();
    for line in out.lines() {
        let line = line.trim();
        if let Some(idx) = line.find(PREFIX) {
            let name = line[idx..].trim().to_string();
            snaps.push(serde_json::json!({
                "name": name,
                "date": name[PREFIX.len()..].to_string(),
            }));
        }
    }
    snaps
}

/// APFS snapshots via `diskutil apfs listSnapshots` (best-effort parse; the
/// output is localized on some systems, so entries that can't be parsed are
/// skipped rather than guessed). Local TM snapshots are filtered out because
/// they are shown separately via tmutil.
#[cfg(target_os = "macos")]
fn list_snapshots(mount: &str) -> Vec<serde_json::Value> {
    let out = match run("diskutil", &["apfs", "listSnapshots", mount]) {
        Some(s) => s,
        None => return Vec::new(),
    };
    let mut snaps: Vec<serde_json::Value> = Vec::new();
    let mut uuid: Option<String> = None;
    let mut name: Option<String> = None;
    let mut date: Option<String> = None;
    let mut size: Option<u64> = None;
    for line in out.lines() {
        let line = line.trim();
        if let Some(v) = line.strip_prefix("UUID:") {
            flush_snapshot(&mut snaps, &mut uuid, &mut name, &mut date, &mut size);
            uuid = Some(v.trim().to_string());
            name = None;
            date = None;
            size = None;
        } else if let Some(v) = line.strip_prefix("Name:") {
            name = Some(v.trim().to_string());
        } else if let Some(v) = line.strip_prefix("Create Date:") {
            date = Some(v.trim().to_string());
        } else if let Some(v) = line.strip_prefix("Size:") {
            size = parse_size(v.trim());
        }
    }
    flush_snapshot(&mut snaps, &mut uuid, &mut name, &mut date, &mut size);
    snaps
}

#[cfg(target_os = "macos")]
fn flush_snapshot(
    snaps: &mut Vec<serde_json::Value>,
    uuid: &mut Option<String>,
    name: &mut Option<String>,
    date: &mut Option<String>,
    size: &mut Option<u64>,
) {
    let uuid = uuid.take();
    let name = name.take();
    if uuid.is_none() && name.is_none() {
        return;
    }
    // Local TM snapshots are reported separately via tmutil.
    if name
        .as_deref()
        .is_some_and(|n| n.starts_with("com.apple.TimeMachine."))
    {
        return;
    }
    let size = size.take();
    snaps.push(serde_json::json!({
        "uuid": uuid,
        "name": name,
        "date": date.take(),
        "size_bytes": size,
    }));
}

/// Parse a human size like "1.2 GB" into bytes (best effort).
#[cfg(target_os = "macos")]
fn parse_size(s: &str) -> Option<u64> {
    let s = s.trim().to_ascii_lowercase();
    let (num, unit) = match s.split_once(' ') {
        Some((n, u)) => (n.trim(), u.trim()),
        None => (s.as_str(), ""),
    };
    let value: f64 = num.trim_end_matches('.').parse().ok()?;
    let mult = match unit {
        u if u.starts_with("tb") => 1024u64.pow(4),
        u if u.starts_with("gb") => 1024u64.pow(3),
        u if u.starts_with("mb") => 1024u64.pow(2),
        u if u.starts_with("kb") => 1024,
        _ => 1,
    };
    Some((value * mult as f64) as u64)
}

#[tauri::command]
pub(crate) fn get_apfs_schedule(state: tauri::State<'_, crate::AppState>) -> JsonResult {
    let settings = load_settings(state).into_data();
    let schedule = settings
        .get("apfs_schedule")
        .cloned()
        .unwrap_or_else(|| serde_json::json!({ "enabled": false, "frequency": "daily", "retention_days": 7, "last_run": null }));
    JsonResult::ok(schedule)
}

#[tauri::command]
pub(crate) fn set_apfs_schedule(
    state: tauri::State<'_, crate::AppState>,
    schedule: serde_json::Value,
) -> JsonResult {
    let _ = save_settings(state, serde_json::json!({ "apfs_schedule": schedule }));
    JsonResult::ok_empty()
}

#[tauri::command]
pub(crate) async fn run_apfs_cleanup(app: tauri::AppHandle) -> JsonResult {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<crate::AppState>();
            let settings = load_settings(state).into_data();
            let schedule = settings
                .get("apfs_schedule")
                .cloned()
                .unwrap_or_else(|| serde_json::json!({ "enabled": false }));
            if schedule.get("enabled").and_then(|v| v.as_bool()) != Some(true) {
                return JsonResult::err("APFS cleanup is not enabled in settings");
            }
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let last_run = schedule
                .get("last_run")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let frequency_hours = match schedule.get("frequency").and_then(|v| v.as_str()) {
                Some("weekly") => 168,
                _ => 24,
            };
            if now - last_run < frequency_hours * 3600 {
                return JsonResult::ok(
                    serde_json::json!({ "status": "skipped", "reason": "Not due yet" }),
                );
            }
            let retention_days = schedule
                .get("retention_days")
                .and_then(|v| v.as_u64())
                .unwrap_or(7);
            let cutoff = now - retention_days * 86400;
            let mut deleted = 0;
            for mount in mount_points() {
                for snap in list_local_tm_snapshots(&mount) {
                    if let Some(date) = snap.get("date").and_then(|v| v.as_str()) {
                        if let Some(ts) = parse_tm_date(date) {
                            if ts < cutoff {
                                if std::process::Command::new("tmutil")
                                    .args(["deletelocalsnapshots", &mount])
                                    .status()
                                    .is_ok()
                                {
                                    deleted += 1;
                                }
                                break;
                            }
                        }
                    }
                }
            }
            let mut updated = schedule.clone();
            updated["last_run"] = serde_json::Value::Number(serde_json::Number::from(now));
            let _ = save_settings(
                app.state::<crate::AppState>(),
                serde_json::json!({ "apfs_schedule": updated }),
            );
            JsonResult::ok(serde_json::json!({ "status": "ok", "deleted": deleted }))
        })
        .await
        .unwrap_or_else(|e| JsonResult::err(format!("APFS cleanup failed: {e}")))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        JsonResult::err("APFS cleanup is only available on macOS")
    }
}

#[cfg(target_os = "macos")]
fn parse_tm_date(s: &str) -> Option<u64> {
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() < 2 {
        return None;
    }
    let date_part = parts[parts.len() - 1];
    let nums: Vec<&str> = date_part.split('-').collect();
    if nums.len() < 4 {
        return None;
    }
    let year = nums[0].parse::<i64>().ok()?;
    let month = nums[1].parse::<u32>().ok()?;
    let day = nums[2].parse::<u32>().ok()?;
    let time = nums[3];
    if time.len() < 6 {
        return None;
    }
    let hour = time[0..2].parse::<u32>().ok()?;
    let min = time[2..4].parse::<u32>().ok()?;
    let sec = time[4..6].parse::<u32>().ok()?;
    let days = (year - 1970) * 365 + (month as i64 - 1) * 30 + (day as i64 - 1);
    let secs = days * 86400 + (hour as i64) * 3600 + (min as i64) * 60 + (sec as i64);
    Some(secs.max(0) as u64)
}
