//! updates - extracted from cmds/apps.rs (contiguous slice, no behavior change).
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

// ── Update discovery ────────────────────────────────────────────────────────

pub(super) fn http_agent(timeout_secs: u64) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(timeout_secs)))
        .build();
    ureq::Agent::new_with_config(config)
}

pub(super) fn http_get_text(url: &str, timeout_secs: u64) -> Result<String, String> {
    let agent = http_agent(timeout_secs);
    let mut response = agent
        .get(url)
        .header(
            "User-Agent",
            concat!("DiskRaptor/", env!("CARGO_PKG_VERSION")),
        )
        .call()
        .map_err(|error| format!("Request failed for {url}: {error}"))?;
    response
        .body_mut()
        .read_to_string()
        .map_err(|error| format!("Could not read response from {url}: {error}"))
}

pub(super) fn http_get_json(url: &str, timeout_secs: u64) -> Result<Value, String> {
    let text = http_get_text(url, timeout_secs)?;
    serde_json::from_str(&text).map_err(|error| format!("Invalid response from {url}: {error}"))
}

pub(super) fn http_download(url: &str, destination: &Path) -> Result<(), String> {
    let agent = http_agent(600);
    let mut response = agent
        .get(url)
        .header(
            "User-Agent",
            concat!("DiskRaptor/", env!("CARGO_PKG_VERSION")),
        )
        .call()
        .map_err(|error| format!("Download failed for {url}: {error}"))?;
    let mut reader = response.body_mut().as_reader();
    let mut file = std::fs::File::create(destination)
        .map_err(|error| format!("Could not create {}: {error}", destination.display()))?;
    let copied = std::io::copy(&mut reader, &mut file)
        .map_err(|error| format!("Could not save {}: {error}", destination.display()))?;
    if copied == 0 {
        return Err("The downloaded update is empty".to_string());
    }
    Ok(())
}

pub(super) fn numeric_version_parts(version: &str) -> Vec<u64> {
    version
        .split(|ch: char| !ch.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .filter_map(|part| part.parse::<u64>().ok())
        .collect()
}

/// Compare dotted versions numerically. Text suffixes such as `1.2.3-beta`
/// are ignored for ordering, and missing components count as zero.
pub(super) fn version_is_newer(available: &str, installed: &str) -> bool {
    let available = available.trim();
    let installed = installed.trim();
    if available.is_empty() || installed.is_empty() {
        return false;
    }
    let next = numeric_version_parts(available);
    let current = numeric_version_parts(installed);
    if next.is_empty() || current.is_empty() {
        return available != installed;
    }
    for index in 0..next.len().max(current.len()) {
        let left = next.get(index).copied().unwrap_or(0);
        let right = current.get(index).copied().unwrap_or(0);
        if left != right {
            return left > right;
        }
    }
    false
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct SparkleRelease {
    pub(super) version: String,
    pub(super) version_is_build: bool,
    pub(super) build_version: Option<String>,
    pub(super) enclosure_url: String,
    pub(super) ed_signature: Option<String>,
}

pub(super) fn sparkle_release_is_newer(
    release: &SparkleRelease,
    version: &str,
    build: &str,
) -> bool {
    if release.version_is_build {
        return version_is_newer(&release.version, build);
    }
    version_is_newer(&release.version, version)
        || release
            .build_version
            .as_deref()
            .is_some_and(|candidate| version_is_newer(candidate, build))
}

pub(super) fn xml_local_name(name: &str) -> &str {
    name.rsplit(':').next().unwrap_or(name)
}

pub(super) fn enclosure_attributes(
    event: &BytesStart,
    url: &mut String,
    signature: &mut Option<String>,
) {
    for attribute in event.attributes().flatten() {
        let key = xml_local_name(attribute.key.as_ref());
        let Ok(value) = attribute.normalized_value(XmlVersion::Implicit1_0) else {
            continue;
        };
        match key {
            "url" => *url = value.into_owned(),
            "edSignature" => *signature = Some(value.into_owned()),
            _ => {}
        }
    }
}

/// Atom feeds use `<link rel="enclosure" href="...">` instead of Sparkle's
/// `<enclosure>` element. Supporting both keeps older feeds working.
pub(super) fn atom_enclosure(event: &BytesStart, url: &mut String) {
    let mut relation = String::new();
    let mut href = String::new();
    for attribute in event.attributes().flatten() {
        let key = xml_local_name(attribute.key.as_ref());
        let Ok(value) = attribute.normalized_value(XmlVersion::Implicit1_0) else {
            continue;
        };
        match key {
            "rel" => relation = value.into_owned(),
            "href" => href = value.into_owned(),
            _ => {}
        }
    }
    if relation == "enclosure" && !href.is_empty() {
        *url = href;
    }
}

/// Parse a Sparkle appcast and return the newest release. Sparkle uses RSS
/// `<item>` elements with `sparkle:shortVersionString` and an `<enclosure>`;
/// some feeds use Atom `<entry>`/`<link>` instead.
pub(super) fn parse_sparkle_appcast(xml: &str) -> Option<SparkleRelease> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut in_item = false;
    let mut short_version = String::new();
    let mut build_version = String::new();
    let mut channel = String::new();
    let mut enclosure_url = String::new();
    let mut ed_signature: Option<String> = None;
    let mut text_target: Option<String> = None;
    let mut text = String::new();
    let mut best: Option<SparkleRelease> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(event)) => {
                let local = xml_local_name(event.name().as_ref()).to_string();
                if local == "item" || local == "entry" {
                    in_item = true;
                    short_version.clear();
                    build_version.clear();
                    channel.clear();
                    enclosure_url.clear();
                    ed_signature = None;
                    text_target = None;
                    text.clear();
                } else if in_item
                    && (local == "shortVersionString" || local == "version" || local == "channel")
                {
                    text_target = Some(local);
                    text.clear();
                } else if in_item && local == "enclosure" {
                    enclosure_attributes(&event, &mut enclosure_url, &mut ed_signature);
                } else if in_item && local == "link" {
                    atom_enclosure(&event, &mut enclosure_url);
                }
            }
            Ok(Event::Empty(event)) => {
                let local = xml_local_name(event.name().as_ref()).to_string();
                if in_item && local == "enclosure" {
                    enclosure_attributes(&event, &mut enclosure_url, &mut ed_signature);
                } else if in_item && local == "link" {
                    atom_enclosure(&event, &mut enclosure_url);
                }
            }
            Ok(Event::Text(event)) => {
                if text_target.is_some() {
                    text.push_str(event.as_ref());
                }
            }
            Ok(Event::CData(event)) => {
                if text_target.is_some() {
                    text.push_str(event.as_ref());
                }
            }
            Ok(Event::End(event)) => {
                let local = xml_local_name(event.name().as_ref()).to_string();
                if in_item {
                    if let Some(target) = text_target.take() {
                        let value = text.trim().to_string();
                        match target.as_str() {
                            "shortVersionString" => short_version = value,
                            "channel" => channel = value,
                            _ => build_version = value,
                        }
                        text.clear();
                    }
                    if local == "item" || local == "entry" {
                        let (version, version_is_build) = if short_version.trim().is_empty() {
                            (build_version.trim().to_string(), true)
                        } else {
                            (short_version.trim().to_string(), false)
                        };
                        let release_build_version = if build_version.trim().is_empty() {
                            None
                        } else {
                            Some(build_version.trim().to_string())
                        };
                        // Channels are optional. Only empty/stable releases are
                        // installed automatically; beta and nightly feeds stay
                        // opt-in through the app itself.
                        let stable_channel = {
                            let channel = channel.trim().to_ascii_lowercase();
                            channel.is_empty()
                                || matches!(channel.as_str(), "stable" | "release" | "production")
                        };
                        if stable_channel && !version.is_empty() && !enclosure_url.trim().is_empty()
                        {
                            let signature = ed_signature
                                .take()
                                .map(|signature| signature.trim().to_string())
                                .filter(|signature| !signature.is_empty());
                            // Sparkle rejects unsigned updates, so never offer a
                            // release that cannot be verified after download.
                            if let Some(signature) = signature {
                                let release = SparkleRelease {
                                    version,
                                    version_is_build,
                                    build_version: release_build_version,
                                    enclosure_url: enclosure_url.trim().to_string(),
                                    ed_signature: Some(signature),
                                };
                                if best.as_ref().is_none_or(|current| {
                                    version_is_newer(&release.version, &current.version)
                                }) {
                                    best = Some(release);
                                }
                            }
                        }
                        in_item = false;
                        short_version.clear();
                        build_version.clear();
                        channel.clear();
                        enclosure_url.clear();
                        ed_signature = None;
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => return None,
            _ => {}
        }
    }
    best
}

pub(super) fn safe_bundle_id(bundle_id: &str) -> bool {
    !bundle_id.is_empty()
        && bundle_id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-')
}

/// Ask Apple's public lookup API for the current App Store version. This uses
/// the native App Store catalogue rather than a command-line package manager;
/// installs are handed back to the App Store itself.
pub(super) fn check_app_store_update(
    app: &MacUpdateCandidate,
) -> Result<Option<AppUpdate>, String> {
    if !safe_bundle_id(&app.bundle_id) {
        return Err("Invalid bundle identifier".to_string());
    }
    let url = format!(
        "https://itunes.apple.com/lookup?bundleId={}&entity=macSoftware",
        app.bundle_id
    );
    let value = http_get_json(&url, 10)?;
    let Some(item) = value
        .get("results")
        .and_then(Value::as_array)
        .and_then(|results| results.first())
    else {
        return Ok(None);
    };
    let available = item
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if !version_is_newer(available, &app.version) {
        return Ok(None);
    }
    Ok(Some(AppUpdate {
        name: app.name.clone(),
        id: app.bundle_id.clone(),
        version: app.version.clone(),
        available: available.to_string(),
        source: "appstore".to_string(),
    }))
}

pub(super) fn check_sparkle_update(app: &MacUpdateCandidate) -> Result<Option<AppUpdate>, String> {
    let xml = http_get_text(&app.feed_url, 10)?;
    let Some(release) = parse_sparkle_appcast(&xml) else {
        // A feed with only unsigned or prerelease entries is not actionable.
        return Ok(None);
    };
    if !sparkle_release_is_newer(&release, &app.version, &app.build_version) {
        return Ok(None);
    }
    Ok(Some(AppUpdate {
        name: app.name.clone(),
        id: app.bundle_id.clone(),
        version: app.version.clone(),
        available: release.version,
        source: "sparkle".to_string(),
    }))
}

pub(super) fn parse_apt_upgradable(text: &str) -> Vec<AppUpdate> {
    let mut updates = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty()
            || line.starts_with("Listing")
            || line.starts_with("WARNING")
            || line.starts_with("N:")
        {
            continue;
        }
        let mut fields = line.split_whitespace();
        let Some(name_field) = fields.next() else {
            continue;
        };
        let Some(available) = fields.next() else {
            continue;
        };
        // Localised "Listing…" headers and warnings do not contain a
        // package/component pair; real apt versions always start with a digit
        // (or an epoch such as `1:2.0`).
        if !name_field.contains('/')
            || !available
                .chars()
                .next()
                .is_some_and(|ch| ch.is_ascii_digit())
        {
            continue;
        }
        let Some(name) = name_field.split('/').next().filter(|name| !name.is_empty()) else {
            continue;
        };
        let installed = line
            .split("[upgradable from:")
            .nth(1)
            .and_then(|rest| rest.split(']').next())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        updates.push(AppUpdate {
            name: name.to_string(),
            id: name.to_string(),
            version: installed,
            available: available.to_string(),
            source: "apt".to_string(),
        });
    }
    updates
}

pub(super) fn parse_dnf_check_update(text: &str) -> Vec<AppUpdate> {
    let mut updates = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty()
            || line.starts_with("Obsoleting")
            || line.starts_with("Last metadata")
            || line.starts_with("Security:")
            || line.starts_with("Package")
        {
            continue;
        }
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() < 3 {
            continue;
        }
        let Some((name, _arch)) = fields[0].rsplit_once('.') else {
            continue;
        };
        if name.is_empty()
            || !fields[1]
                .chars()
                .next()
                .is_some_and(|ch| ch.is_ascii_digit())
        {
            continue;
        }
        updates.push(AppUpdate {
            name: name.to_string(),
            id: name.to_string(),
            version: String::new(),
            available: fields[1].to_string(),
            source: "dnf".to_string(),
        });
    }
    updates
}

pub(super) fn parse_pacman_qu(text: &str) -> Vec<AppUpdate> {
    let mut updates = Vec::new();
    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() < 4 || fields[2] != "->" {
            continue;
        }
        updates.push(AppUpdate {
            name: fields[0].to_string(),
            id: fields[0].to_string(),
            version: fields[1].to_string(),
            available: fields[3].to_string(),
            source: "pacman".to_string(),
        });
    }
    updates
}

pub(super) fn parse_zypper_updates(text: &str) -> Vec<AppUpdate> {
    let mut updates = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty()
            || line.starts_with('S')
            || line.starts_with('+')
            || line.starts_with('-')
            || line.starts_with('V')
        {
            continue;
        }
        let fields: Vec<&str> = line.split('|').map(str::trim).collect();
        if fields.len() < 5 {
            continue;
        }
        let name = fields[2];
        let current = fields[3];
        let available = fields[4];
        if name.is_empty() || available.is_empty() {
            continue;
        }
        updates.push(AppUpdate {
            name: name.to_string(),
            id: name.to_string(),
            version: current.to_string(),
            available: available.to_string(),
            source: "zypper".to_string(),
        });
    }
    updates
}

pub(super) fn parse_flatpak_updates(text: &str) -> Vec<AppUpdate> {
    let mut updates = Vec::new();
    for line in text.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() {
            continue;
        }
        let (id, available) = match line.split_once('\t') {
            Some((id, version)) => (id.trim(), version.trim()),
            None => (line.trim(), ""),
        };
        // Flatpak application ids are reverse-DNS; anything else is a warning
        // or progress line.
        if !id.contains('.') || id.contains(' ') {
            continue;
        }
        updates.push(AppUpdate {
            name: id.to_string(),
            id: id.to_string(),
            version: String::new(),
            available: available.to_string(),
            source: "flatpak".to_string(),
        });
    }
    updates
}

pub(super) fn parse_snap_refresh(text: &str) -> Vec<AppUpdate> {
    let mut updates = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("Name") || line.starts_with('-') {
            continue;
        }
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() < 3 {
            continue;
        }
        // "All snaps up to date." and similar status lines are not table rows;
        // real rows always have a numeric revision in the third column.
        if fields[2].parse::<u64>().is_err() {
            continue;
        }
        updates.push(AppUpdate {
            name: fields[0].to_string(),
            id: fields[0].to_string(),
            version: String::new(),
            available: fields[1].to_string(),
            source: "snap".to_string(),
        });
    }
    updates
}

pub(super) fn dedupe_updates(updates: &mut Vec<AppUpdate>) {
    let mut seen = HashSet::new();
    updates.retain(|update| seen.insert((update.source.clone(), update.id.clone())));
}

pub(crate) fn check_macos_updates() -> Value {
    if in_mac_sandbox() {
        return json!({
            "supported": false,
            "error": "App updates in the sandboxed Mac App Store build are handled by the App Store.",
            "updates": [],
        });
    }
    let candidates = mac_update_candidates();
    if candidates.is_empty() {
        return json!({
            "supported": false,
            "error": "No App Store or Sparkle-based applications were found.",
            "updates": [],
        });
    }

    // App Store lookups and appcast requests are independent; checking them in
    // parallel keeps the manager responsive on machines with many apps.
    let results: Vec<Result<Option<AppUpdate>, String>> = candidates
        .par_iter()
        .map(|app| {
            if app.app_store {
                check_app_store_update(app)
            } else {
                check_sparkle_update(app)
            }
        })
        .collect();

    let mut updates = Vec::new();
    let mut errors = Vec::new();
    let mut checked = 0usize;
    for result in results {
        match result {
            Ok(update) => {
                checked += 1;
                if let Some(update) = update {
                    updates.push(update);
                }
            }
            Err(error) => errors.push(error),
        }
    }

    if checked == 0 {
        return json!({
            "supported": false,
            "error": if errors.is_empty() {
                "Could not query any native update source.".to_string()
            } else {
                errors.join("; ")
            },
            "updates": [],
        });
    }
    dedupe_updates(&mut updates);
    json!({ "supported": true, "updates": updates_json(&updates) })
}

pub(crate) fn check_linux_updates() -> Value {
    let mut updates = Vec::new();
    let mut sources: Vec<&str> = Vec::new();
    let mut errors: Vec<String> = Vec::new();

    let native_checked = if command_exists("apt") {
        match run_capture("apt", &["list", "--upgradable"]) {
            Some((true, out, _)) => {
                updates.extend(parse_apt_upgradable(&out));
                sources.push("apt");
                true
            }
            Some((false, _, err)) => {
                errors.push(format!("apt: {}", first_error(&err)));
                true
            }
            None => false,
        }
    } else if command_exists("dnf") {
        // dnf exits 100 when updates are available, so the status is ignored.
        match run_capture("dnf", &["-q", "check-update"]) {
            Some((_, out, _)) => {
                updates.extend(parse_dnf_check_update(&out));
                sources.push("dnf");
                true
            }
            None => false,
        }
    } else if command_exists("zypper") {
        match run_capture("zypper", &["-q", "list-updates"]) {
            Some((_, out, _)) => {
                updates.extend(parse_zypper_updates(&out));
                sources.push("zypper");
                true
            }
            None => false,
        }
    } else if command_exists("pacman") {
        // pacman -Qu exits 1 when nothing is upgradable.
        match run_capture("pacman", &["-Qu"]) {
            Some((_, out, _)) => {
                updates.extend(parse_pacman_qu(&out));
                sources.push("pacman");
                true
            }
            None => false,
        }
    } else {
        false
    };
    if !native_checked {
        errors.push("No native package manager found (apt, dnf, zypper, pacman)".to_string());
    }

    if command_exists("flatpak") {
        if let Some((true, out, _)) = run_capture(
            "flatpak",
            &["remote-ls", "--updates", "--columns=application,version"],
        ) {
            updates.extend(parse_flatpak_updates(&out));
            sources.push("flatpak");
        } else {
            errors.push("Flatpak update check failed".to_string());
        }
    }
    if command_exists("snap") {
        if let Some((true, out, _)) = run_capture("snap", &["refresh", "--list"]) {
            updates.extend(parse_snap_refresh(&out));
            sources.push("snap");
        } else {
            errors.push("Snap update check failed".to_string());
        }
    }

    if sources.is_empty() {
        return json!({
            "supported": false,
            "error": if errors.is_empty() {
                "No supported package manager found (apt, dnf, zypper, pacman, flatpak, snap)."
                    .to_string()
            } else {
                errors.join("; ")
            },
            "updates": [],
        });
    }
    dedupe_updates(&mut updates);
    json!({ "supported": true, "updates": updates_json(&updates) })
}
