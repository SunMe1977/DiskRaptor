//! macos - extracted from cmds/apps.rs (contiguous slice, no behavior change).
use base64::Engine as _;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};
use rayon::prelude::*;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;

use super::*;
use crate::cmds::system::{dir_size, in_mac_sandbox};

// ── macOS inventory ─────────────────────────────────────────────────────────

pub(super) fn mac_app_dirs() -> Vec<(i32, PathBuf)> {
    let mut paths: Vec<(i32, PathBuf)> = vec![
        (10, PathBuf::from("/System/Applications")),
        (11, PathBuf::from("/System/Applications/Utilities")),
        (20, PathBuf::from("/Applications")),
        (21, PathBuf::from("/Applications/Utilities")),
    ];
    if let Some(home) = dirs::home_dir() {
        paths.push((40, home.join("Applications")));
    }
    paths
}

/// Collect `.app` bundles below `dir`, including vendor folders such as
/// `/Applications/Adobe …/Photoshop.app`. Bundles themselves are never
/// descended into, so helper apps nested inside another bundle are ignored.
pub(super) fn collect_mac_app_paths(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    if depth == 0 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_bundle = path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("app"));
        if is_bundle {
            // Follows symlinks, so /Applications links to /System apps count.
            if path.is_dir() {
                out.push(path);
            }
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        // Don't follow directory symlinks; they can form cycles.
        if file_type.is_dir() {
            collect_mac_app_paths(&path, depth - 1, out);
        }
    }
}

/// Information read from an app bundle's `Contents/Info.plist`.
#[derive(Clone, Debug, Default)]
pub(super) struct MacBundleInfo {
    pub(super) version: String,
    pub(super) build_version: String,
    pub(super) bundle_id: String,
    pub(super) icon: Option<String>,
    pub(super) feed_url: String,
    pub(super) public_ed_key: String,
    pub(super) app_store: bool,
}

impl MacBundleInfo {
    /// The update channel the app itself exposes. App Store apps update through
    /// the App Store; direct apps use their own Sparkle appcast. Anything else is
    /// deliberately treated as "no native update channel" instead of falling
    /// back to a package manager.
    pub(super) fn native_update_source(&self) -> &'static str {
        if self.app_store {
            "appstore"
        } else if self
            .feed_url
            .trim()
            .to_ascii_lowercase()
            .starts_with("https://")
            && !self.public_ed_key.trim().is_empty()
        {
            "sparkle"
        } else {
            ""
        }
    }
}

/// Read version, bundle id, icon and native update information from
/// `Contents/Info.plist`. Uses the `plist` crate so binary plists (the default
/// for most built bundles) work.
pub(super) fn mac_bundle_info(app: &Path) -> MacBundleInfo {
    let app_store = app.join("Contents/_MASReceipt/receipt").is_file();
    let plist_path = app.join("Contents/Info.plist");
    let Ok(value) = plist::Value::from_file(&plist_path) else {
        return MacBundleInfo {
            app_store,
            ..MacBundleInfo::default()
        };
    };
    let Some(dictionary) = value.as_dictionary() else {
        return MacBundleInfo {
            app_store,
            ..MacBundleInfo::default()
        };
    };
    let get = |key: &str| {
        dictionary
            .get(key)
            .and_then(|value| value.as_string())
            .map(str::to_string)
    };
    let build_version = get("CFBundleVersion").unwrap_or_default();
    let version = get("CFBundleShortVersionString")
        .filter(|version| !version.is_empty())
        .or_else(|| {
            if build_version.is_empty() {
                None
            } else {
                Some(build_version.clone())
            }
        })
        .unwrap_or_default();
    let bundle_id = get("CFBundleIdentifier").unwrap_or_default();
    let icon = get("CFBundleIconFile").or_else(|| get("CFBundleIconName"));
    MacBundleInfo {
        version,
        build_version,
        bundle_id,
        icon,
        feed_url: get("SUFeedURL").unwrap_or_default(),
        public_ed_key: get("SUPublicEDKey").unwrap_or_default(),
        app_store,
    }
}

pub(super) fn mac_bundle_icon(app: &Path, icon: Option<&str>) -> String {
    let resources = app.join("Contents/Resources");
    if let Some(icon) = icon {
        let mut candidates = vec![resources.join(icon)];
        if !icon.to_ascii_lowercase().ends_with(".icns") {
            candidates.push(resources.join(format!("{icon}.icns")));
        }
        for candidate in candidates {
            if candidate.is_file() {
                return candidate.to_string_lossy().into_owned();
            }
        }
    }
    // Fall back to the largest .icns in the bundle.
    let mut best: Option<(u64, PathBuf)> = None;
    if let Ok(entries) = std::fs::read_dir(&resources) {
        for entry in entries.flatten() {
            let path = entry.path();
            let is_icns = path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("icns"))
                .unwrap_or(false);
            if !is_icns {
                continue;
            }
            let len = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
            if best.as_ref().is_none_or(|(current, _)| len > *current) {
                best = Some((len, path));
            }
        }
    }
    best.map(|(_, path)| path.to_string_lossy().into_owned())
        .unwrap_or_default()
}

pub(crate) fn list_macos_apps() -> Result<Vec<Value>, String> {
    let mut chosen: HashMap<String, (i32, Value)> = HashMap::new();
    let mut seen_paths: HashSet<PathBuf> = HashSet::new();
    for (priority, dir) in mac_app_dirs() {
        let mut candidates = Vec::new();
        collect_mac_app_paths(&dir, 3, &mut candidates);
        for path in candidates {
            let identity = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
            if !seen_paths.insert(identity) {
                continue;
            }
            let Some(name) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            let info = mac_bundle_info(&path);
            let icon_path = mac_bundle_icon(&path, info.icon.as_deref());
            // A few entries in /Applications are symlinks into /System; size the
            // target, not the link (dir_size uses symlink_metadata).
            let size_path = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
            let install_size = dir_size(&size_path);
            let install_date = std::fs::metadata(&path)
                .and_then(|meta| meta.modified())
                .ok()
                .map(|time| {
                    chrono::DateTime::<chrono::Local>::from(time)
                        .format("%Y-%m-%d")
                        .to_string()
                })
                .unwrap_or_default();

            let app = json!({
                "name": name,
                "version": info.version,
                "publisher": info.bundle_id,
                "install_location": path.to_string_lossy(),
                "uninstall_string": "",
                "quiet_uninstall": "",
                "icon_path": icon_path,
                "install_size": install_size,
                "install_date": install_date,
                "estimated_size_kb": install_size / 1024,
                "package_id": info.bundle_id,
                "package_source": info.native_update_source(),
            });

            let key = if info.bundle_id.is_empty() {
                format!("name:{}", name.to_lowercase())
            } else {
                format!("id:{}", info.bundle_id.to_lowercase())
            };
            match chosen.get(&key) {
                Some((current, _)) if *current > priority => {}
                _ => {
                    chosen.insert(key, (priority, app));
                }
            }
        }
    }
    let mut apps: Vec<Value> = chosen.into_values().map(|(_, app)| app).collect();
    apps.sort_by(|a, b| {
        let left = a["name"].as_str().unwrap_or("").to_lowercase();
        let right = b["name"].as_str().unwrap_or("").to_lowercase();
        left.cmp(&right)
    });
    Ok(apps)
}

/// A bundle that exposes a native update channel. Sizes and icons are not
/// needed here, so the update check stays fast even with hundreds of apps.
#[derive(Clone, Debug)]
pub(super) struct MacUpdateCandidate {
    pub(super) name: String,
    pub(super) version: String,
    pub(super) build_version: String,
    pub(super) bundle_id: String,
    pub(super) feed_url: String,
    pub(super) app_store: bool,
}

pub(super) fn mac_update_candidates() -> Vec<MacUpdateCandidate> {
    let mut chosen: HashMap<String, (i32, MacUpdateCandidate)> = HashMap::new();
    let mut seen_paths: HashSet<PathBuf> = HashSet::new();
    for (priority, dir) in mac_app_dirs() {
        let mut paths = Vec::new();
        collect_mac_app_paths(&dir, 3, &mut paths);
        for path in paths {
            let identity = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
            if !seen_paths.insert(identity.clone()) {
                continue;
            }
            // Apple updates system apps through macOS itself, not the App
            // Store page or an appcast.
            if identity.starts_with("/System") {
                continue;
            }
            let Some(name) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            let info = mac_bundle_info(&path);
            if info.bundle_id.is_empty() || info.native_update_source().is_empty() {
                continue;
            }
            let candidate = MacUpdateCandidate {
                name: name.to_string(),
                version: info.version,
                build_version: info.build_version,
                bundle_id: info.bundle_id.clone(),
                feed_url: info.feed_url,
                app_store: info.app_store,
            };
            let key = info.bundle_id.to_lowercase();
            match chosen.get(&key) {
                Some((current, _)) if *current > priority => {}
                _ => {
                    chosen.insert(key, (priority, candidate));
                }
            }
        }
    }
    chosen.into_values().map(|(_, app)| app).collect()
}

// ── macOS icons ─────────────────────────────────────────────────────────────

/// Prefer an icon between 64 and 256 px: crisp on screen without turning a
/// single 1024 px ICNS payload into a multi-megabyte IPC response. If the
/// bundle only has tiny or huge variants, pick the closest usable one.
pub(super) fn icon_width_rank(width: u32) -> (u8, u32) {
    if (64..=256).contains(&width) {
        (2, width)
    } else if width < 64 {
        (1, width)
    } else {
        (0, u32::MAX - width)
    }
}

/// Extract a moderately sized PNG-encoded icon from an `.icns` container.
/// Modern macOS bundles embed PNG payloads (ic07…ic14); older formats fall
/// back to `sips` on the caller side.
pub(super) fn icns_png(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.len() < 8 || &bytes[..4] != b"icns" {
        return None;
    }
    let declared = u32::from_be_bytes(bytes[4..8].try_into().ok()?) as usize;
    let end = declared.min(bytes.len());
    let mut position = 8usize;
    let mut best: Option<((u8, u32), Vec<u8>)> = None;
    while position.saturating_add(8) <= end {
        let length =
            u32::from_be_bytes(bytes[position + 4..position + 8].try_into().ok()?) as usize;
        if length < 8 || position.saturating_add(length) > end {
            break;
        }
        let payload = &bytes[position + 8..position + length];
        if payload.len() >= 24 && &payload[..8] == b"\x89PNG\r\n\x1a\n" {
            let width = u32::from_be_bytes(payload[16..20].try_into().ok()?);
            let rank = icon_width_rank(width);
            if best.as_ref().is_none_or(|(current, _)| rank > *current) {
                best = Some((rank, payload.to_vec()));
            }
        }
        position += length;
    }
    best.map(|(_, data)| data)
}

pub(super) fn icns_via_sips(path: &Path) -> Option<Vec<u8>> {
    if in_mac_sandbox() {
        return None;
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    let output = std::env::temp_dir().join(format!(
        "diskraptor-icon-{}-{stamp}.png",
        std::process::id()
    ));
    let status = Command::new("sips")
        .arg("-s")
        .arg("format")
        .arg("png")
        .arg(path)
        .arg("--out")
        .arg(&output)
        .status()
        .ok()?;
    if !status.success() {
        let _ = std::fs::remove_file(&output);
        return None;
    }
    let bytes = std::fs::read(&output).ok();
    let _ = std::fs::remove_file(&output);
    bytes
}

pub(super) fn file_data_url(path: &Path) -> Option<String> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    let bytes = std::fs::read(path).ok()?;
    let (mime, data) = match extension.as_str() {
        "icns" => (
            "image/png",
            icns_png(&bytes).or_else(|| icns_via_sips(path))?,
        ),
        "png" => ("image/png", bytes),
        "svg" => ("image/svg+xml", bytes),
        "jpg" | "jpeg" => ("image/jpeg", bytes),
        "webp" => ("image/webp", bytes),
        _ => return None,
    };
    Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(data)
    ))
}

/// Return a data URL for an app icon. `path` may be an icon file, an `.app`
/// bundle (macOS) or a bare icon name (Linux).
pub(crate) fn icon_data_url(path: &str) -> Option<String> {
    let path = path.trim();
    if path.is_empty() {
        return None;
    }
    let candidate = Path::new(path);
    if candidate.is_dir() {
        let icon = mac_bundle_icon(candidate, None);
        if icon.is_empty() {
            return None;
        }
        return file_data_url(Path::new(&icon));
    }
    if candidate.is_file() {
        return file_data_url(candidate);
    }
    #[cfg(target_os = "linux")]
    {
        linux_icon_index()
            .get(&path.to_lowercase())
            .and_then(|found| file_data_url(found))
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}
