//! desktop - extracted from cmds/apps.rs (contiguous slice, no behavior change).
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

// ── .desktop parsing (Linux) ────────────────────────────────────────────────

#[derive(Debug, Default, Clone)]
pub(super) struct DesktopEntry {
    pub(super) name: String,
    pub(super) exec: String,
    pub(super) icon: String,
    pub(super) app_type: String,
    pub(super) no_display: bool,
    pub(super) hidden: bool,
    pub(super) only_show_in: Vec<String>,
    pub(super) not_show_in: Vec<String>,
    pub(super) flatpak_id: String,
}

/// Parse the `[Desktop Entry]` group. Values from action groups (`[Desktop
/// Action ...]`) must not leak into the inventory, so only the main group is
/// considered.
pub(super) fn parse_desktop_entry(content: &str) -> DesktopEntry {
    let mut entry = DesktopEntry::default();
    let mut in_main = false;
    for raw in content.lines() {
        let line = raw.trim();
        if line.starts_with('[') && line.ends_with(']') {
            in_main = line == "[Desktop Entry]";
            continue;
        }
        if !in_main || line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        let value = value.trim();
        match key {
            "Name" => entry.name = value.to_string(),
            "Exec" => entry.exec = value.to_string(),
            "Icon" => entry.icon = value.to_string(),
            "Type" => entry.app_type = value.to_string(),
            "NoDisplay" => entry.no_display = value.eq_ignore_ascii_case("true"),
            "Hidden" => entry.hidden = value.eq_ignore_ascii_case("true"),
            "OnlyShowIn" => entry.only_show_in = split_desktop_list(value),
            "NotShowIn" => entry.not_show_in = split_desktop_list(value),
            "X-Flatpak" => entry.flatpak_id = value.to_string(),
            _ => {}
        }
    }
    entry
}

pub(super) fn split_desktop_list(value: &str) -> Vec<String> {
    value
        .split(';')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .map(|part| part.to_lowercase())
        .collect()
}

/// Split an `Exec=` line into tokens, honouring quotes and backslash escapes.
pub(super) fn split_command(exec: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for ch in exec.chars() {
        if escaped {
            current.push(ch);
            escaped = false;
            continue;
        }
        match quote {
            Some(q) => {
                if ch == q {
                    quote = None;
                } else if ch == '\\' {
                    escaped = true;
                } else {
                    current.push(ch);
                }
            }
            None => {
                if ch == '"' || ch == '\'' {
                    quote = Some(ch);
                } else if ch == '\\' {
                    escaped = true;
                } else if ch.is_whitespace() {
                    if !current.is_empty() {
                        out.push(std::mem::take(&mut current));
                    }
                } else {
                    current.push(ch);
                }
            }
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    // Drop desktop-entry field codes (%f, %U, %i, …).
    out.retain(|token| !(token.starts_with('%') && token.len() == 2));
    out
}

/// First real executable of an `Exec=` line, skipping `env` and `VAR=value`
/// prefixes that desktop files occasionally use.
pub(super) fn exec_program(exec: &str) -> Option<String> {
    let tokens = split_command(exec);
    let mut index = 0;
    while index < tokens.len() {
        let token = &tokens[index];
        if token == "env" {
            index += 1;
            while index < tokens.len() && tokens[index].contains('=') {
                index += 1;
            }
            continue;
        }
        if !token.contains('/') && token.contains('=') {
            index += 1;
            continue;
        }
        break;
    }
    tokens.get(index).cloned()
}

pub(super) fn flatpak_app_id(exec: &str) -> Option<String> {
    let tokens = split_command(exec);
    let pos = tokens.iter().position(|token| {
        Path::new(token).file_name().and_then(|name| name.to_str()) == Some("flatpak")
    })?;
    let run = tokens[pos + 1..].iter().position(|token| token == "run")? + pos + 1;
    tokens[run + 1..]
        .iter()
        .find(|token| !token.starts_with('-') && !token.contains('='))
        .cloned()
}

pub(super) fn snap_package(exec: &str, desktop_stem: &str) -> String {
    let tokens = split_command(exec);
    if let Some(pos) = tokens.iter().position(|token| {
        Path::new(token).file_name().and_then(|name| name.to_str()) == Some("snap")
    }) {
        if tokens.get(pos + 1).map(String::as_str) == Some("run") {
            if let Some(package) = tokens.get(pos + 2) {
                return package.clone();
            }
        }
    }
    for token in &tokens {
        if let Some(rest) = token.strip_prefix("/snap/bin/") {
            return rest.split('/').next().unwrap_or(rest).to_string();
        }
    }
    desktop_stem
        .split('_')
        .next()
        .unwrap_or(desktop_stem)
        .to_string()
}

pub(super) fn resolve_exec(program: &str) -> Option<PathBuf> {
    if program.is_empty() {
        return None;
    }
    let path = Path::new(program);
    if path.is_absolute() {
        return Some(path.to_path_buf());
    }
    let search = std::env::var_os("PATH")?;
    std::env::split_paths(&search)
        .map(|dir| dir.join(program))
        .find(|candidate| candidate.is_file())
}

pub(super) fn desktop_visible(entry: &DesktopEntry) -> bool {
    let current: Vec<String> = std::env::var("XDG_CURRENT_DESKTOP")
        .unwrap_or_default()
        .split(':')
        .map(|part| part.trim().to_lowercase())
        .filter(|part| !part.is_empty())
        .collect();
    if current.is_empty() {
        return true;
    }
    if !entry.only_show_in.is_empty()
        && !entry
            .only_show_in
            .iter()
            .any(|desktop| current.contains(desktop))
    {
        return false;
    }
    !entry
        .not_show_in
        .iter()
        .any(|desktop| current.contains(desktop))
}

// ── Linux icon index ────────────────────────────────────────────────────────

pub(super) fn linux_icon_search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(home) = dirs::home_dir() {
        dirs.push(home.join(".local/share/icons"));
        dirs.push(home.join(".icons"));
        dirs.push(home.join(".local/share/flatpak/exports/share/icons"));
        dirs.push(home.join(".local/share/pixmaps"));
    }
    dirs.push(PathBuf::from("/usr/local/share/icons"));
    dirs.push(PathBuf::from("/usr/local/share/pixmaps"));
    dirs.push(PathBuf::from("/usr/share/icons"));
    dirs.push(PathBuf::from("/usr/share/pixmaps"));
    dirs.push(PathBuf::from("/var/lib/flatpak/exports/share/icons"));
    dirs.push(PathBuf::from("/var/lib/snapd/desktop/icons"));
    if let Ok(data_dirs) = std::env::var("XDG_DATA_DIRS") {
        for dir in data_dirs.split(':').filter(|dir| !dir.is_empty()) {
            dirs.push(PathBuf::from(dir).join("icons"));
            dirs.push(PathBuf::from(dir).join("pixmaps"));
        }
    }
    let mut seen = HashSet::new();
    dirs.retain(|dir| seen.insert(dir.clone()) && dir.is_dir());
    dirs
}

pub(super) fn icon_pixel_size(path: &Path) -> u32 {
    let text = path.to_string_lossy();
    let bytes = text.as_bytes();
    let mut best = 0u32;
    let mut index = 0usize;
    while index < bytes.len() {
        if !bytes[index].is_ascii_digit() {
            index += 1;
            continue;
        }
        let start = index;
        while index < bytes.len() && bytes[index].is_ascii_digit() {
            index += 1;
        }
        let width = text[start..index].parse::<u32>().unwrap_or(0);
        if index < bytes.len() && (bytes[index] == b'x' || bytes[index] == b'X') {
            let height_start = index + 1;
            let mut height_end = height_start;
            while height_end < bytes.len() && bytes[height_end].is_ascii_digit() {
                height_end += 1;
            }
            if height_end > height_start {
                let height = text[height_start..height_end].parse::<u32>().unwrap_or(0);
                best = best.max(width.min(height));
                index = height_end;
            }
        }
    }
    best
}

pub(super) fn icon_score(path: &Path) -> u32 {
    let lower = path.to_string_lossy().to_lowercase();
    let scalable = lower.contains("/scalable/") || lower.ends_with(".svg");
    if scalable {
        return 4096;
    }
    icon_pixel_size(path).max(1)
}

pub(super) fn icon_aliases(stem: &str) -> Vec<String> {
    let mut aliases = Vec::new();
    if let Some((_, last)) = stem.rsplit_once('.') {
        aliases.push(last.to_string());
    }
    if let Some((first, _)) = stem.split_once('_') {
        aliases.push(first.to_string());
    }
    if let Some(rest) = stem.strip_prefix("snap.") {
        aliases.push(rest.to_string());
        if let Some((_, last)) = rest.rsplit_once('.') {
            aliases.push(last.to_string());
        }
    }
    aliases
}

/// Index every icon file under `dirs` by file stem, keeping the highest
/// resolution variant. Alias entries cover snap/flatpak naming schemes.
pub(super) fn build_icon_index_from(dirs: &[PathBuf]) -> HashMap<String, PathBuf> {
    let mut index: HashMap<String, (u32, PathBuf)> = HashMap::new();
    let mut insert = |name: &str, score: u32, path: &Path| {
        let key = name.trim().to_lowercase();
        if key.is_empty() {
            return;
        }
        if index.get(&key).is_none_or(|(current, _)| score > *current) {
            index.insert(key, (score, path.to_path_buf()));
        }
    };
    for dir in dirs {
        for entry in walkdir::WalkDir::new(dir)
            .max_depth(7)
            .follow_links(false)
            .into_iter()
            .filter_map(Result::ok)
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let extension = path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.to_ascii_lowercase());
            if !matches!(
                extension.as_deref(),
                Some("png") | Some("svg") | Some("xpm")
            ) {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            let score = icon_score(path);
            insert(stem, score, path);
            for alias in icon_aliases(&stem.to_lowercase()) {
                insert(&alias, score, path);
            }
        }
    }
    index
        .into_iter()
        .map(|(name, (_, path))| (name, path))
        .collect()
}

pub(super) fn linux_icon_index() -> &'static HashMap<String, PathBuf> {
    static INDEX: OnceLock<HashMap<String, PathBuf>> = OnceLock::new();
    INDEX.get_or_init(|| build_icon_index_from(&linux_icon_search_dirs()))
}

pub(super) fn resolve_icon(candidates: &[String], index: &HashMap<String, PathBuf>) -> String {
    for candidate in candidates {
        if candidate.is_empty() {
            continue;
        }
        let path = Path::new(candidate);
        if path.is_absolute() && path.is_file() {
            return candidate.clone();
        }
        if candidate.contains('/') {
            continue;
        }
        if let Some(found) = index.get(&candidate.to_lowercase()) {
            return found.to_string_lossy().into_owned();
        }
    }
    String::new()
}
