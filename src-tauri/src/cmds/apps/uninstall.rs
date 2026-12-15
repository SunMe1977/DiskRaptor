//! uninstall - extracted from cmds/apps.rs (contiguous slice, no behavior change).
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

// ── Uninstall ───────────────────────────────────────────────────────────────

pub(super) fn validate_mac_bundle(location: &str) -> Result<PathBuf, String> {
    let location = location.trim();
    if location.is_empty() {
        return Err("No application bundle path was provided".to_string());
    }
    let raw = PathBuf::from(location);
    if !raw.is_absolute() {
        return Err("Application path must be absolute".to_string());
    }
    let path =
        std::fs::canonicalize(&raw).map_err(|error| format!("Application not found: {error}"))?;
    if path.extension().and_then(|ext| ext.to_str()) != Some("app") || !path.is_dir() {
        return Err("Not a macOS application bundle".to_string());
    }
    if path.starts_with("/System") || path.starts_with("/usr") || path.starts_with("/bin") {
        return Err("macOS system applications cannot be removed".to_string());
    }
    if !path.join("Contents/Info.plist").is_file() {
        return Err("Not a macOS application bundle (missing Contents/Info.plist)".to_string());
    }
    Ok(path)
}

pub(super) fn quit_mac_app(path: &Path) {
    if in_mac_sandbox() {
        return;
    }
    let bundle_id = mac_bundle_info(path).bundle_id;
    let script = if bundle_id.is_empty() {
        let Some(name) = path.file_stem().and_then(|stem| stem.to_str()) else {
            return;
        };
        format!(
            "tell application \"{}\" to quit",
            name.replace('\\', "\\\\").replace('"', "\\\"")
        )
    } else {
        format!(
            "tell application id \"{}\" to quit",
            bundle_id.replace('\\', "\\\\").replace('"', "\\\"")
        )
    };
    let _ = Command::new("osascript").args(["-e", &script]).status();
    std::thread::sleep(std::time::Duration::from_millis(400));
}

pub(super) fn wait_path_gone(path: &Path) -> bool {
    for attempt in 0..20 {
        if !path.exists() {
            return true;
        }
        if attempt < 19 {
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
    }
    false
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn uninstall_macos(
    name: &str,
    install_location: &str,
    package_id: &str,
    package_source: &str,
    uninstall_string: &str,
    quiet_uninstall: &str,
) -> Result<(), String> {
    if in_mac_sandbox() {
        return Err(
            "Uninstalling applications is not available in the sandboxed Mac App Store build. \
             Drag the app from Applications to the Trash in Finder instead."
                .to_string(),
        );
    }

    let custom = if quiet_uninstall.trim().is_empty() {
        uninstall_string.trim()
    } else {
        quiet_uninstall.trim()
    };
    if !custom.is_empty() {
        let status = Command::new("sh")
            .args(["-c", custom])
            .status()
            .map_err(|error| format!("Failed to execute uninstaller: {error}"))?;
        if !status.success() {
            return Err(format!(
                "Uninstaller failed with exit code {:?}",
                status.code()
            ));
        }
        return Ok(());
    }

    let path = validate_mac_bundle(install_location).map_err(|error| {
        if install_location.trim().is_empty() {
            format!("{error} (no bundle path for '{name}')")
        } else {
            error
        }
    })?;

    let _ = (package_id, package_source);
    quit_mac_app(&path);
    ::trash::delete(&path)
        .map_err(|error| format!("Could not move {} to the Trash: {error}", path.display()))?;

    if wait_path_gone(&path) {
        return Ok(());
    }
    Err(format!(
        "{} is still present after uninstalling. It may be protected by macOS.",
        path.display()
    ))
}

pub(super) fn resolve_linux_package(install_location: &str) -> Option<(String, String)> {
    let location = install_location.trim();
    if location.is_empty() {
        return None;
    }
    let path = Path::new(location);
    if let Some(rest) = location.strip_prefix("/snap/bin/") {
        return Some((
            rest.split('/').next().unwrap_or(rest).to_string(),
            "snap".to_string(),
        ));
    }
    if location.contains("/var/lib/snapd/desktop/applications/") {
        let stem = path.file_stem().and_then(|stem| stem.to_str())?;
        return Some((
            stem.split('_').next().unwrap_or(stem).to_string(),
            "snap".to_string(),
        ));
    }
    if location.contains("/flatpak/exports/share/applications/") {
        let stem = path.file_stem().and_then(|stem| stem.to_str())?;
        return Some((stem.to_string(), "flatpak".to_string()));
    }

    let mut candidates = vec![location.to_string()];
    if let Ok(canonical) = std::fs::canonicalize(path) {
        let canonical = canonical.to_string_lossy().into_owned();
        if canonical != location {
            candidates.push(canonical);
        }
    }
    let owners = native_owners(&candidates);
    let package = candidates
        .iter()
        .find_map(|candidate| owners.get(candidate))?
        .clone();
    let source = native_source()?;
    Some((package, source.to_string()))
}

pub(super) fn package_installed(source: &str, id: &str) -> bool {
    match source {
        "apt" => run_capture("dpkg-query", &["-W", "-f=${Status}", id])
            .map(|(ok, out, _)| ok && out.contains("install ok installed"))
            .unwrap_or(false),
        "dnf" | "zypper" | "rpm" => run_capture("rpm", &["-q", id])
            .map(|(ok, _, _)| ok)
            .unwrap_or(false),
        "pacman" => run_capture("pacman", &["-Q", id])
            .map(|(ok, _, _)| ok)
            .unwrap_or(false),
        "flatpak" => run_capture("flatpak", &["info", id])
            .map(|(ok, _, _)| ok)
            .unwrap_or(false),
        "snap" => run_capture("snap", &["list", id])
            .map(|(ok, _, _)| ok)
            .unwrap_or(false),
        _ => false,
    }
}

pub(crate) fn uninstall_linux(
    name: &str,
    install_location: &str,
    package_id: &str,
    package_source: &str,
    uninstall_string: &str,
    quiet_uninstall: &str,
) -> Result<(), String> {
    let custom = if quiet_uninstall.trim().is_empty() {
        uninstall_string.trim()
    } else {
        quiet_uninstall.trim()
    };
    if !custom.is_empty() {
        let status = Command::new("sh")
            .args(["-c", custom])
            .status()
            .map_err(|error| format!("Failed to execute uninstaller: {error}"))?;
        if !status.success() {
            return Err(format!(
                "Uninstaller failed with exit code {:?}",
                status.code()
            ));
        }
        return Ok(());
    }

    let (id, source) = if package_id.trim().is_empty() {
        resolve_linux_package(install_location).ok_or_else(|| {
            format!(
                "Could not determine which package owns '{}'. Uninstall '{name}' with your package manager instead.",
                if install_location.is_empty() {
                    name
                } else {
                    install_location
                }
            )
        })?
    } else {
        let source = if package_source.trim().is_empty() {
            // Older callers may not send package_source; recover it from the
            // desktop file / executable location when possible.
            resolve_linux_package(install_location)
                .map(|(_, source)| source)
                .or_else(|| native_source().map(str::to_string))
                .unwrap_or_default()
        } else {
            package_source.trim().to_string()
        };
        (package_id.trim().to_string(), source)
    };

    if !valid_package_id(&id) {
        return Err("Invalid package id".to_string());
    }

    let (program, args): (&str, Vec<&str>) = match source.as_str() {
        "apt" => ("apt-get", vec!["remove", "-y", id.as_str()]),
        "dnf" => ("dnf", vec!["remove", "-y", id.as_str()]),
        "zypper" => ("zypper", vec!["--non-interactive", "remove", id.as_str()]),
        "pacman" => ("pacman", vec!["-Rns", "--noconfirm", id.as_str()]),
        "rpm" => ("rpm", vec!["-e", id.as_str()]),
        "flatpak" => ("flatpak", vec!["uninstall", "-y", "--app", id.as_str()]),
        "snap" => ("snap", vec!["remove", id.as_str()]),
        other => return Err(format!("Unknown package source: {other}")),
    };

    let result = if source == "flatpak" {
        match run_capture(program, &args) {
            Some((true, out, err)) => (true, out, err),
            Some(failed) => run_elevated(program, &args).unwrap_or(failed),
            None => return Err(format!("{program} is not available")),
        }
    } else {
        run_elevated(program, &args).ok_or_else(|| format!("{program} is not available"))?
    };

    let (ok, out, err) = result;
    if !ok {
        let detail = if err.trim().is_empty() {
            out.trim().to_string()
        } else {
            err.trim().to_string()
        };
        return Err(format!("{program} could not uninstall {id}: {detail}"));
    }

    // The command exiting 0 is not proof: wait until the package is actually
    // gone, the same way the Windows path verifies the registry entry.
    for attempt in 0..20 {
        if !package_installed(&source, &id) {
            return Ok(());
        }
        if attempt < 19 {
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
    }
    Err(format!(
        "{program} finished, but '{id}' is still installed. Administrator privileges or user interaction may be required."
    ))
}
