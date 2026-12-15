//! linux - extracted from cmds/apps.rs (contiguous slice, no behavior change).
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

// ── Linux package ownership / sizes / versions ──────────────────────────────

pub(super) fn native_source() -> Option<&'static str> {
    if command_exists("dpkg") || command_exists("apt-get") {
        Some("apt")
    } else if command_exists("dnf") {
        Some("dnf")
    } else if command_exists("zypper") {
        Some("zypper")
    } else if command_exists("pacman") {
        Some("pacman")
    } else if command_exists("rpm") {
        Some("rpm")
    } else {
        None
    }
}

pub(super) fn rpm_owner(path: &str) -> Option<String> {
    let (ok, out, _) = run_capture("rpm", &["-qf", "--queryformat", "%{NAME}", path])?;
    let name = out.trim();
    if ok && !name.is_empty() && !name.contains('/') && !name.contains(' ') {
        Some(name.to_string())
    } else {
        None
    }
}

pub(super) fn pacman_owner(path: &str) -> Option<String> {
    let (_, out, _) = run_capture("pacman", &["-Qo", path])?;
    let (_, rest) = out.split_once(" is owned by ")?;
    rest.split_whitespace().next().map(str::to_string)
}

/// Map executable paths to the native package that owns them. Debian-family
/// systems answer in one `dpkg -S` call; rpm/pacman are queried in parallel.
pub(super) fn native_owners(paths: &[String]) -> HashMap<String, String> {
    let mut owners = HashMap::new();
    if paths.is_empty() {
        return owners;
    }
    if command_exists("dpkg") {
        for chunk in paths.chunks(200) {
            let mut args: Vec<&str> = vec!["-S"];
            args.extend(chunk.iter().map(String::as_str));
            // dpkg exits non-zero when some files are unowned but still prints
            // the matches it found, so the exit status is ignored on purpose.
            if let Some((_, out, _)) = run_capture("dpkg", &args) {
                for line in out.lines() {
                    let Some((packages, path)) = line.split_once(": ") else {
                        continue;
                    };
                    let package = packages.split(',').next().unwrap_or("").trim();
                    if !package.is_empty() && !package.contains(' ') {
                        owners
                            .entry(path.trim().to_string())
                            .or_insert_with(|| package.to_string());
                    }
                }
            }
        }
    } else if command_exists("rpm") {
        let results: Vec<(String, Option<String>)> = paths
            .par_iter()
            .map(|path| (path.clone(), rpm_owner(path)))
            .collect();
        for (path, owner) in results {
            if let Some(owner) = owner {
                owners.insert(path, owner);
            }
        }
    } else if command_exists("pacman") {
        let results: Vec<(String, Option<String>)> = paths
            .par_iter()
            .map(|path| (path.clone(), pacman_owner(path)))
            .collect();
        for (path, owner) in results {
            if let Some(owner) = owner {
                owners.insert(path, owner);
            }
        }
    }
    owners
}

/// Installed package name → (size in bytes, version).
pub(super) fn native_package_meta() -> HashMap<String, (u64, String)> {
    let mut meta = HashMap::new();
    if command_exists("dpkg-query") {
        if let Some((true, out, _)) = run_capture(
            "dpkg-query",
            &["-W", "-f=${Package}\t${Installed-Size}\t${Version}\n"],
        ) {
            for line in out.lines() {
                let mut fields = line.split('\t');
                let (Some(package), Some(size_kb), Some(version)) =
                    (fields.next(), fields.next(), fields.next())
                else {
                    continue;
                };
                let size = size_kb
                    .trim()
                    .parse::<u64>()
                    .unwrap_or(0)
                    .saturating_mul(1024);
                meta.insert(package.to_string(), (size, version.trim().to_string()));
            }
        }
    } else if command_exists("rpm") {
        if let Some((true, out, _)) = run_capture(
            "rpm",
            &["-qa", "--queryformat", "%{NAME}\t%{SIZE}\t%{VERSION}\n"],
        ) {
            for line in out.lines() {
                let mut fields = line.split('\t');
                let (Some(package), Some(size), Some(version)) =
                    (fields.next(), fields.next(), fields.next())
                else {
                    continue;
                };
                meta.insert(
                    package.to_string(),
                    (
                        size.trim().parse::<u64>().unwrap_or(0),
                        version.trim().to_string(),
                    ),
                );
            }
        }
    } else if command_exists("pacman") {
        if let Some((true, out, _)) = run_capture("pacman", &["-Qi"]) {
            let mut name = String::new();
            let mut version = String::new();
            let mut size = 0u64;
            for line in out.lines() {
                let Some((key, value)) = line.split_once(':') else {
                    continue;
                };
                match key.trim() {
                    "Name" => {
                        if !name.is_empty() {
                            meta.insert(
                                std::mem::take(&mut name),
                                (size, std::mem::take(&mut version)),
                            );
                            size = 0;
                        }
                        name = value.trim().to_string();
                    }
                    "Version" => version = value.trim().to_string(),
                    "Installed Size" => size = parse_size(value),
                    _ => {}
                }
            }
            if !name.is_empty() {
                meta.insert(name, (size, version));
            }
        }
    }
    meta
}

pub(super) fn flatpak_versions() -> HashMap<String, String> {
    let mut versions = HashMap::new();
    if let Some((true, out, _)) = run_capture(
        "flatpak",
        &["list", "--app", "--columns=application,version"],
    ) {
        for line in out.lines() {
            let line = line.trim_end();
            if line.trim().is_empty() {
                continue;
            }
            match line.split_once('\t') {
                Some((id, version)) => {
                    versions.insert(id.trim().to_string(), version.trim().to_string());
                }
                None => {
                    versions.insert(line.trim().to_string(), String::new());
                }
            }
        }
    }
    versions
}

pub(super) fn flatpak_size(id: &str) -> u64 {
    run_capture("flatpak", &["info", "--show-size", id])
        .map(|(ok, out, _)| if ok { parse_size(out.trim()) } else { 0 })
        .unwrap_or(0)
}

pub(super) fn snap_versions() -> HashMap<String, String> {
    let mut versions = HashMap::new();
    if let Some((true, out, _)) = run_capture("snap", &["list"]) {
        for (index, line) in out.lines().enumerate() {
            if index == 0 || line.trim().is_empty() || line.starts_with('-') {
                continue;
            }
            let fields: Vec<&str> = line.split_whitespace().collect();
            if fields.len() >= 2 {
                versions.insert(fields[0].to_string(), fields[1].to_string());
            }
        }
    }
    versions
}

pub(super) fn snap_size(package: &str) -> u64 {
    let link = Path::new("/snap").join(package).join("current");
    let resolved = std::fs::canonicalize(&link).unwrap_or(link);
    dir_size(&resolved)
}

// ── Linux app inventory ─────────────────────────────────────────────────────

#[derive(Clone, Copy)]
pub(super) enum DesktopKind {
    Native,
    Flatpak,
    Snap,
}

pub(super) struct DesktopSource {
    pub(super) dir: PathBuf,
    pub(super) priority: i32,
    pub(super) kind: DesktopKind,
}

pub(super) struct LinuxApp {
    pub(super) name: String,
    pub(super) version: String,
    pub(super) exec_path: Option<PathBuf>,
    pub(super) install_location: String,
    pub(super) icon_candidates: Vec<String>,
    pub(super) icon: String,
    pub(super) package_id: String,
    pub(super) package_source: String,
    pub(super) size: u64,
    pub(super) priority: i32,
}

pub(super) fn linux_desktop_sources() -> Vec<DesktopSource> {
    let mut sources: Vec<DesktopSource> = Vec::new();
    let mut add = |dir: PathBuf, priority: i32, kind: DesktopKind| {
        if dir.is_dir() {
            sources.push(DesktopSource {
                dir,
                priority,
                kind,
            });
        }
    };
    if let Some(home) = dirs::home_dir() {
        add(
            home.join(".local/share/flatpak/exports/share/applications"),
            55,
            DesktopKind::Flatpak,
        );
        add(
            home.join(".local/share/applications"),
            60,
            DesktopKind::Native,
        );
    }
    if let Ok(data_home) = std::env::var("XDG_DATA_HOME") {
        if !data_home.is_empty() {
            add(
                PathBuf::from(data_home).join("applications"),
                58,
                DesktopKind::Native,
            );
        }
    }
    add(
        PathBuf::from("/var/lib/flatpak/exports/share/applications"),
        45,
        DesktopKind::Flatpak,
    );
    add(
        PathBuf::from("/var/lib/snapd/desktop/applications"),
        40,
        DesktopKind::Snap,
    );
    add(
        PathBuf::from("/usr/local/share/applications"),
        30,
        DesktopKind::Native,
    );
    add(
        PathBuf::from("/usr/share/applications"),
        20,
        DesktopKind::Native,
    );
    if let Ok(data_dirs) = std::env::var("XDG_DATA_DIRS") {
        for dir in data_dirs.split(':').filter(|dir| !dir.is_empty()) {
            if dir != "/usr/share" && dir != "/usr/local/share" {
                add(
                    PathBuf::from(dir).join("applications"),
                    25,
                    DesktopKind::Native,
                );
            }
        }
    }
    let mut seen = HashSet::new();
    sources.retain(|source| seen.insert(source.dir.clone()));
    sources
}

pub(super) fn linux_apps() -> Vec<LinuxApp> {
    let mut apps: Vec<LinuxApp> = Vec::new();
    let mut by_name: HashMap<String, usize> = HashMap::new();
    for source in linux_desktop_sources() {
        let Ok(entries) = std::fs::read_dir(&source.dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("desktop") {
                continue;
            }
            let Ok(content) = std::fs::read_to_string(&path) else {
                continue;
            };
            let desktop = parse_desktop_entry(&content);
            if desktop.name.is_empty()
                || desktop.no_display
                || desktop.hidden
                || (!desktop.app_type.is_empty()
                    && !desktop.app_type.eq_ignore_ascii_case("application"))
                || !desktop_visible(&desktop)
            {
                continue;
            }
            let stem = path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .unwrap_or("")
                .to_string();
            let program = exec_program(&desktop.exec).unwrap_or_default();
            let exec_path = resolve_exec(&program);

            let (package_id, package_source, install_location) = match source.kind {
                DesktopKind::Flatpak => {
                    let id = if !desktop.flatpak_id.is_empty() {
                        desktop.flatpak_id.clone()
                    } else if let Some(id) = flatpak_app_id(&desktop.exec) {
                        id
                    } else {
                        stem.clone()
                    };
                    (
                        id,
                        "flatpak".to_string(),
                        path.to_string_lossy().into_owned(),
                    )
                }
                DesktopKind::Snap => (
                    snap_package(&desktop.exec, &stem),
                    "snap".to_string(),
                    path.to_string_lossy().into_owned(),
                ),
                DesktopKind::Native => (
                    String::new(),
                    String::new(),
                    exec_path
                        .as_ref()
                        .map(|exe| exe.to_string_lossy().into_owned())
                        .unwrap_or_else(|| program.clone()),
                ),
            };

            let mut icon_candidates = vec![desktop.icon.clone(), stem.clone()];
            if !package_id.is_empty() {
                icon_candidates.push(package_id.clone());
            }
            let simple_name = desktop.name.to_lowercase().replace(' ', "-");
            icon_candidates.push(simple_name);

            let app = LinuxApp {
                name: desktop.name,
                version: String::new(),
                exec_path,
                install_location,
                icon_candidates,
                icon: String::new(),
                package_id,
                package_source,
                size: 0,
                priority: source.priority,
            };

            let key = app.name.to_lowercase();
            match by_name.get(&key) {
                Some(&existing) if apps[existing].priority > app.priority => {}
                Some(&existing) => {
                    // Prefer a later, higher-priority copy (user override,
                    // flatpak export, …) over the system-wide entry.
                    apps[existing] = app;
                }
                None => {
                    by_name.insert(key, apps.len());
                    apps.push(app);
                }
            }
        }
    }
    apps
}

pub(super) fn annotate_native_packages(apps: &mut [LinuxApp]) {
    let mut candidate_paths: Vec<String> = Vec::new();
    for app in apps.iter() {
        if !app.package_source.is_empty() {
            continue;
        }
        if let Some(path) = &app.exec_path {
            let raw = path.to_string_lossy().into_owned();
            candidate_paths.push(raw.clone());
            if let Ok(canonical) = std::fs::canonicalize(path) {
                let canonical = canonical.to_string_lossy().into_owned();
                if canonical != raw {
                    candidate_paths.push(canonical);
                }
            }
        }
    }
    candidate_paths.sort();
    candidate_paths.dedup();

    let owners = native_owners(&candidate_paths);
    let meta = native_package_meta();
    let source = native_source().unwrap_or("");

    for app in apps.iter_mut() {
        if app.package_source.is_empty() {
            if let Some(path) = &app.exec_path {
                let raw = path.to_string_lossy().into_owned();
                let canonical = std::fs::canonicalize(path)
                    .ok()
                    .map(|path| path.to_string_lossy().into_owned());
                let package = owners
                    .get(&raw)
                    .or_else(|| canonical.as_ref().and_then(|path| owners.get(path)));
                if let Some(package) = package {
                    app.package_id = package.clone();
                    app.package_source = source.to_string();
                    if let Some((size, version)) = meta.get(package) {
                        app.size = *size;
                        app.version = version.clone();
                    }
                }
            }
            if app.size == 0 {
                app.size = app
                    .exec_path
                    .as_ref()
                    .and_then(|path| std::fs::metadata(path).ok())
                    .map(|meta| meta.len())
                    .unwrap_or(0);
            }
        }
    }
}

pub(crate) fn list_linux_apps() -> Result<Vec<Value>, String> {
    let mut apps = linux_apps();
    annotate_native_packages(&mut apps);

    let flatpak_versions = flatpak_versions();
    let snap_versions = snap_versions();
    for app in apps.iter_mut() {
        match app.package_source.as_str() {
            "flatpak" => {
                if let Some(version) = flatpak_versions.get(&app.package_id) {
                    app.version = version.clone();
                }
                if app.size == 0 {
                    app.size = flatpak_size(&app.package_id);
                }
            }
            "snap" => {
                if let Some(version) = snap_versions.get(&app.package_id) {
                    app.version = version.clone();
                }
                if app.size == 0 {
                    app.size = snap_size(&app.package_id);
                }
            }
            _ => {}
        }
    }

    let index = linux_icon_index();
    for app in apps.iter_mut() {
        app.icon = resolve_icon(&app.icon_candidates, index);
    }

    apps.sort_by_key(|a| a.name.to_lowercase());
    Ok(apps
        .into_iter()
        .map(|app| {
            json!({
                "name": app.name,
                "version": app.version,
                "publisher": "",
                "install_location": app.install_location,
                "uninstall_string": "",
                "quiet_uninstall": "",
                "icon_path": app.icon,
                "install_size": app.size,
                "install_date": "",
                "estimated_size_kb": app.size / 1024,
                "package_id": app.package_id,
                "package_source": app.package_source,
            })
        })
        .collect())
}
