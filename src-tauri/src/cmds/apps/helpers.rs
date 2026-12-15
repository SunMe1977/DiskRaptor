//! helpers - extracted from cmds/apps.rs (contiguous slice, no behavior change).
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

// ── Shared helpers ──────────────────────────────────────────────────────────

/// Run a command and capture its output, including non-zero exits (several
/// package managers use exit codes to signal "updates available").
pub(super) fn run_capture(cmd: &str, args: &[&str]) -> Option<(bool, String, String)> {
    // Bounded (120s) so a hung package-manager helper cannot wedge the
    // caller forever; forced C locale + non-interactive apt frontends keep
    // every parser below deterministic (see crate::proc).
    let out = crate::proc::run_bounded_output(
        cmd,
        args,
        &[
            ("LC_ALL", "C"),
            ("LANG", "C"),
            ("DEBIAN_FRONTEND", "noninteractive"),
            ("NEEDRESTART_MODE", "a"),
        ],
        Duration::from_secs(120),
    )?;
    Some((
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

/// Package ids are passed to package managers as arguments; reject values that
/// could be parsed as options or that contain shell-hostile whitespace.
pub(super) fn valid_package_id(id: &str) -> bool {
    !id.is_empty()
        && !id.starts_with('-')
        && !id.chars().any(|ch| ch.is_whitespace() || ch.is_control())
}

/// Is `name` present in `PATH`? Deliberately avoids spawning `which`.
pub(crate) fn command_exists(name: &str) -> bool {
    let Some(path) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&path).any(|dir| dir.join(name).is_file())
}

pub(super) fn first_error(stderr: &str) -> String {
    stderr
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("")
        .to_string()
}

/// Parse human-readable sizes like `12.34 MiB`, `1.2 GB` or a bare byte count.
pub(super) fn parse_size(text: &str) -> u64 {
    let mut number = String::new();
    let mut unit = String::new();
    for ch in text.chars() {
        if ch.is_ascii_digit() || ch == '.' || ch == ',' {
            number.push(if ch == ',' { '.' } else { ch });
        } else if ch.is_ascii_alphabetic() {
            unit.push(ch.to_ascii_lowercase());
        }
    }
    let Ok(value) = number.parse::<f64>() else {
        return 0;
    };
    let multiplier = match unit.as_str() {
        "" | "b" => 1.0,
        "k" | "kb" | "kib" => 1024.0,
        "m" | "mb" | "mib" => 1024.0 * 1024.0,
        "g" | "gb" | "gib" => 1024.0 * 1024.0 * 1024.0,
        "t" | "tb" | "tib" => 1024.0 * 1024.0 * 1024.0 * 1024.0,
        _ => 1.0,
    };
    (value * multiplier) as u64
}

#[derive(Clone, Debug)]
pub(super) struct AppUpdate {
    pub(super) name: String,
    pub(super) id: String,
    pub(super) version: String,
    pub(super) available: String,
    pub(super) source: String,
}

impl AppUpdate {
    pub(super) fn to_json(&self) -> Value {
        json!({
            "name": self.name,
            "id": self.id,
            "version": self.version,
            "available": self.available,
            "source": self.source,
        })
    }
}

pub(super) fn updates_json(updates: &[AppUpdate]) -> Value {
    Value::Array(updates.iter().map(AppUpdate::to_json).collect())
}
