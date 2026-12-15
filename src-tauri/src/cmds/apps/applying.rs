//! applying - extracted from cmds/apps.rs (contiguous slice, no behavior change).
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

// ── Applying updates ────────────────────────────────────────────────────────

pub(super) fn run_elevated(program: &str, args: &[&str]) -> Option<(bool, String, String)> {
    // GUI processes cannot answer a sudo password prompt; prefer polkit and use
    // non-interactive sudo as a fallback for terminals/desktop sessions with
    // cached credentials.
    if command_exists("pkexec") {
        let mut all: Vec<&str> = Vec::with_capacity(args.len() + 1);
        all.push(program);
        all.extend_from_slice(args);
        if let Some(result) = run_capture("pkexec", &all) {
            return Some(result);
        }
    }
    if command_exists("sudo") {
        let mut all: Vec<&str> = Vec::with_capacity(args.len() + 2);
        all.push("-n");
        all.push(program);
        all.extend_from_slice(args);
        if let Some(result) = run_capture("sudo", &all) {
            return Some(result);
        }
    }
    run_capture(program, args)
}

pub(super) enum MacUpdateOutcome {
    Installed(String),
    Pending(String),
}

pub(super) fn find_mac_app_by_bundle_id(bundle_id: &str) -> Option<PathBuf> {
    for (_, dir) in mac_app_dirs() {
        let mut paths = Vec::new();
        collect_mac_app_paths(&dir, 3, &mut paths);
        for path in paths {
            let canonical = std::fs::canonicalize(&path).unwrap_or(path);
            if canonical.starts_with("/System") {
                continue;
            }
            let info = mac_bundle_info(&canonical);
            if info.bundle_id.eq_ignore_ascii_case(bundle_id) {
                return Some(canonical);
            }
        }
    }
    None
}

pub(super) fn sparkle_archive_extension(url: &str) -> Option<&'static str> {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    let extension = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    match extension.as_str() {
        "zip" => Some("zip"),
        "dmg" => Some("dmg"),
        "pkg" => Some("pkg"),
        _ => None,
    }
}

pub(super) struct TempWorkspace {
    pub(super) path: PathBuf,
    pub(super) cleanup: bool,
}

impl TempWorkspace {
    pub(super) fn new() -> Result<Self, String> {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!(
            "diskraptor-mac-update-{}-{stamp}",
            std::process::id()
        ));
        std::fs::create_dir_all(&path)
            .map_err(|error| format!("Could not create update workspace: {error}"))?;
        Ok(Self {
            path,
            cleanup: true,
        })
    }

    /// Keep the downloaded archive around when an external installer has to
    /// open it after this function returns.
    pub(super) fn keep(mut self) {
        self.cleanup = false;
    }
}

impl Drop for TempWorkspace {
    fn drop(&mut self) {
        if self.cleanup {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }
}

pub(super) struct MountedDmg {
    pub(super) mount: PathBuf,
}

impl MountedDmg {
    pub(super) fn attach(archive: &Path, mount: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(mount)
            .map_err(|error| format!("Could not create mount point: {error}"))?;
        let status = Command::new("hdiutil")
            .args([
                "attach",
                "-nobrowse",
                "-readonly",
                "-noautoopen",
                "-mountpoint",
            ])
            .arg(mount)
            .arg(archive)
            .status()
            .map_err(|error| format!("Could not mount the update image: {error}"))?;
        if !status.success() {
            return Err("Could not mount the downloaded update image".to_string());
        }
        Ok(Self {
            mount: mount.to_path_buf(),
        })
    }
}

impl Drop for MountedDmg {
    fn drop(&mut self) {
        let _ = Command::new("hdiutil")
            .args(["detach", "-force"])
            .arg(&self.mount)
            .status();
    }
}

pub(super) fn code_team_id(bundle: &Path) -> Option<String> {
    let output = Command::new("codesign")
        .args(["-dv", "--verbose=4"])
        .arg(bundle)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stderr);
    text.lines().find_map(|line| {
        line.strip_prefix("TeamIdentifier=")
            .map(str::trim)
            .filter(|value| !value.is_empty() && *value != "not set")
            .map(str::to_string)
    })
}

pub(super) fn verify_mac_code_signature(bundle: &Path) -> Result<(), String> {
    let output = Command::new("codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(bundle)
        .output()
        .map_err(|error| format!("Could not verify the update signature: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let detail = first_error(&String::from_utf8_lossy(&output.stderr));
        Err(format!(
            "The downloaded application is not correctly signed: {detail}"
        ))
    }
}

pub(super) fn clean_base64(value: &str) -> String {
    value.chars().filter(|ch| !ch.is_whitespace()).collect()
}

/// Verify the Ed25519 signature Sparkle publishes for the archive. This is the
/// same signature Sparkle itself checks before installing an update.
pub(super) fn verify_sparkle_signature(
    app: &Path,
    archive: &Path,
    signature: Option<&str>,
) -> Result<(), String> {
    let info = mac_bundle_info(app);
    let public_key = clean_base64(&info.public_ed_key);
    if public_key.is_empty() {
        return Err("This app does not publish a Sparkle Ed25519 public key".to_string());
    }
    let signature = signature
        .map(clean_base64)
        .filter(|signature| !signature.is_empty())
        .ok_or_else(|| "The update is not signed in the appcast".to_string())?;

    let key_bytes = base64::engine::general_purpose::STANDARD
        .decode(public_key)
        .map_err(|error| format!("Invalid Sparkle public key: {error}"))?;
    if key_bytes.len() != 32 {
        return Err("Invalid Sparkle public key length".to_string());
    }
    let mut key_array = [0u8; 32];
    key_array.copy_from_slice(&key_bytes);
    let verifying_key = VerifyingKey::from_bytes(&key_array)
        .map_err(|error| format!("Invalid Sparkle public key: {error}"))?;

    let signature_bytes = base64::engine::general_purpose::STANDARD
        .decode(signature)
        .map_err(|error| format!("Invalid Sparkle signature: {error}"))?;
    if signature_bytes.len() != 64 {
        return Err("Invalid Sparkle signature length".to_string());
    }
    let mut signature_array = [0u8; 64];
    signature_array.copy_from_slice(&signature_bytes);
    let signature = Signature::from_bytes(&signature_array);

    let bytes = std::fs::read(archive)
        .map_err(|error| format!("Could not read the downloaded update: {error}"))?;
    verifying_key
        .verify(&bytes, &signature)
        .map_err(|_| "The update signature is invalid".to_string())
}

pub(super) fn find_app_with_bundle_id(root: &Path, bundle_id: &str) -> Option<PathBuf> {
    let mut paths = Vec::new();
    collect_mac_app_paths(root, 5, &mut paths);
    paths.into_iter().find(|path| {
        mac_bundle_info(path)
            .bundle_id
            .eq_ignore_ascii_case(bundle_id)
    })
}

pub(super) fn mac_bundle_is_newer(next: &MacBundleInfo, current: &MacBundleInfo) -> bool {
    if version_is_newer(&next.version, &current.version) {
        return true;
    }
    next.version == current.version
        && !next.build_version.is_empty()
        && !current.build_version.is_empty()
        && version_is_newer(&next.build_version, &current.build_version)
}

pub(super) fn install_bundle_update(
    old_path: &Path,
    new_path: &Path,
    expected: &MacBundleInfo,
) -> Result<String, String> {
    let new_info = mac_bundle_info(new_path);
    if !new_info.bundle_id.eq_ignore_ascii_case(&expected.bundle_id) {
        return Err("The update contains a different application".to_string());
    }
    if !mac_bundle_is_newer(&new_info, expected) {
        return Err(format!(
            "The downloaded version ({}) is not newer than the installed version ({})",
            new_info.version, expected.version
        ));
    }
    verify_mac_code_signature(new_path)?;

    let old_team = code_team_id(old_path)
        .ok_or_else(|| "The installed app has no Developer ID signature".to_string())?;
    let new_team = code_team_id(new_path)
        .ok_or_else(|| "The downloaded app has no Developer ID signature".to_string())?;
    if old_team != new_team {
        return Err("The update is signed by a different developer".to_string());
    }

    quit_mac_app(old_path);
    let name = old_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("Application.app");
    let backup =
        old_path.with_file_name(format!(".{name}.diskraptor-backup-{}", std::process::id()));
    if backup.exists() {
        let _ = std::fs::remove_dir_all(&backup);
    }
    std::fs::rename(old_path, &backup).map_err(|error| {
        format!("Could not replace {name}: {error}. Administrator permission may be required.")
    })?;

    let copied = Command::new("ditto")
        .arg(new_path)
        .arg(old_path)
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    if !copied {
        let _ = std::fs::remove_dir_all(old_path);
        let _ = std::fs::rename(&backup, old_path);
        return Err(format!("Could not copy the update into {name}"));
    }

    let installed = mac_bundle_info(old_path);
    if !installed
        .bundle_id
        .eq_ignore_ascii_case(&expected.bundle_id)
        || !mac_bundle_is_newer(&installed, expected)
    {
        let _ = std::fs::remove_dir_all(old_path);
        let _ = std::fs::rename(&backup, old_path);
        return Err("The installed app did not report the expected version".to_string());
    }
    if ::trash::delete(&backup).is_err() {
        let _ = std::fs::remove_dir_all(&backup);
    }
    Ok(installed.version)
}

pub(super) fn install_sparkle_archive(
    old_path: &Path,
    expected: &MacBundleInfo,
    archive: &Path,
    workspace: &TempWorkspace,
) -> Result<MacUpdateOutcome, String> {
    let extension = archive
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match extension.as_str() {
        "zip" => {
            let extract = workspace.path.join("extract");
            std::fs::create_dir_all(&extract)
                .map_err(|error| format!("Could not prepare the update: {error}"))?;
            let status = Command::new("ditto")
                .args(["-x", "-k"])
                .arg(archive)
                .arg(&extract)
                .status()
                .map_err(|error| format!("Could not extract the update: {error}"))?;
            if !status.success() {
                return Err("Could not extract the downloaded update".to_string());
            }
            let new_app = find_app_with_bundle_id(&extract, &expected.bundle_id)
                .ok_or_else(|| "The update archive does not contain the app".to_string())?;
            install_bundle_update(old_path, &new_app, expected).map(MacUpdateOutcome::Installed)
        }
        "dmg" => {
            let mount = workspace.path.join("mount");
            let mounted = MountedDmg::attach(archive, &mount)?;
            let result = match find_app_with_bundle_id(&mount, &expected.bundle_id) {
                Some(new_app) => install_bundle_update(old_path, &new_app, expected)
                    .map(MacUpdateOutcome::Installed),
                None => {
                    drop(mounted);
                    Command::new("open")
                        .arg(archive)
                        .status()
                        .map_err(|error| format!("Could not open the update image: {error}"))?;
                    Ok(MacUpdateOutcome::Pending(
                        "Opened the official update image; finish the installation in Finder."
                            .to_string(),
                    ))
                }
            };
            result
        }
        "pkg" => {
            let status = Command::new("open")
                .arg(archive)
                .status()
                .map_err(|error| format!("Could not open the update installer: {error}"))?;
            if !status.success() {
                return Err("Could not open the update installer".to_string());
            }
            Ok(MacUpdateOutcome::Pending(
                "Opened the signed package installer; finish the installation there.".to_string(),
            ))
        }
        _ => Err("Unsupported update archive type".to_string()),
    }
}

pub(super) fn run_sparkle_update(bundle_id: &str) -> Result<Value, String> {
    let app_path = find_mac_app_by_bundle_id(bundle_id)
        .ok_or_else(|| "Could not find the installed application".to_string())?;
    let info = mac_bundle_info(&app_path);
    if info.app_store {
        return Err("This application is managed by the App Store".to_string());
    }
    if !info
        .feed_url
        .trim()
        .to_ascii_lowercase()
        .starts_with("https://")
    {
        return Err("This application does not publish a secure update feed".to_string());
    }

    let xml = http_get_text(&info.feed_url, 10)?;
    let release = parse_sparkle_appcast(&xml)
        .ok_or_else(|| "No usable release found in the appcast".to_string())?;
    if !sparkle_release_is_newer(&release, &info.version, &info.build_version) {
        return Err("This application is already up to date".to_string());
    }
    let extension = sparkle_archive_extension(&release.enclosure_url)
        .ok_or_else(|| "The update URL does not point to a supported archive".to_string())?;
    if !release
        .enclosure_url
        .trim()
        .to_ascii_lowercase()
        .starts_with("https://")
    {
        return Err("The update download is not served over HTTPS".to_string());
    }

    let workspace = TempWorkspace::new()?;
    let archive = workspace.path.join(format!("update.{extension}"));
    http_download(&release.enclosure_url, &archive)?;
    verify_sparkle_signature(&app_path, &archive, release.ed_signature.as_deref())?;

    match install_sparkle_archive(&app_path, &info, &archive, &workspace)? {
        MacUpdateOutcome::Installed(version) => Ok(json!({
            "success": true,
            "output": format!("Updated {} to {version}", info.bundle_id),
        })),
        MacUpdateOutcome::Pending(message) => {
            // The external installer still needs the downloaded file after we
            // return, so do not let the workspace guard delete it yet.
            workspace.keep();
            Ok(json!({
                "success": true,
                "pending": true,
                "output": message,
            }))
        }
    }
}

pub(super) fn open_app_store_updates() -> Result<Value, String> {
    let opened = Command::new("open")
        .arg("macappstore://showUpdatesPage")
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    if !opened {
        let fallback = Command::new("open")
            .args(["-a", "App Store"])
            .status()
            .map(|status| status.success())
            .unwrap_or(false);
        if !fallback {
            return Err("Could not open the App Store".to_string());
        }
    }
    Ok(json!({
        "success": true,
        "pending": true,
        "output": "Opened the App Store Updates page. Finish the update there.",
    }))
}

pub(crate) fn run_macos_update(id: &str, source: &str) -> Result<Value, String> {
    if in_mac_sandbox() {
        return Err(
            "Updating apps is not available in the sandboxed Mac App Store build.".to_string(),
        );
    }
    let id = id.trim();
    if !safe_bundle_id(id) {
        return Err("Invalid bundle identifier".to_string());
    }
    match source {
        "appstore" => open_app_store_updates(),
        "sparkle" => run_sparkle_update(id),
        other => Err(format!("Unknown update source: {other}")),
    }
}

pub(crate) fn run_linux_update(id: &str, source: &str) -> Result<Value, String> {
    let id = id.trim();
    if id.is_empty() {
        return Err("Missing package id".to_string());
    }
    if !valid_package_id(id) {
        return Err("Invalid package id".to_string());
    }
    let (program, args): (&str, Vec<&str>) = match source {
        "apt" => ("apt-get", vec!["install", "--only-upgrade", "-y", id]),
        "dnf" => ("dnf", vec!["upgrade", "-y", id]),
        "zypper" => ("zypper", vec!["--non-interactive", "update", id]),
        "pacman" => ("pacman", vec!["-S", "--noconfirm", id]),
        "flatpak" => ("flatpak", vec!["update", "-y", "--app", id]),
        "snap" => ("snap", vec!["refresh", id]),
        other => return Err(format!("Unknown update source: {other}")),
    };

    let result = if source == "flatpak" {
        // User installations need no elevation; system installations use
        // polkit, so retry once through pkexec if the direct call fails.
        match run_capture(program, &args) {
            Some((true, out, err)) => (true, out, err),
            Some(failed) => run_elevated(program, &args).unwrap_or(failed),
            None => return Err(format!("{program} is not available")),
        }
    } else {
        run_elevated(program, &args).ok_or_else(|| format!("{program} could not be executed"))?
    };

    let (ok, out, err) = result;
    if ok {
        Ok(json!({ "success": true, "output": out.trim() }))
    } else {
        let detail = if err.trim().is_empty() {
            out.trim().to_string()
        } else {
            err.trim().to_string()
        };
        Err(format!("{program} could not update {id}: {detail}"))
    }
}
