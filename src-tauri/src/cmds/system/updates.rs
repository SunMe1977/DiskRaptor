//! updates - extracted from cmds/system.rs (contiguous slice, no behavior change).
use super::*;
use crate::{state::DiskRaptorError, JsonResult};

/// Parse the table printed by `winget list --upgrade-available`.
///
/// Columns are located from the header line (Name / Id / Version / Available /
/// Source); the dashed separator line below it is the anchor. Long names may
/// wrap onto a continuation line with an empty Id column, which is appended to
/// the previous entry.
#[cfg(target_os = "windows")]
pub(super) fn parse_winget_upgrades(text: &str) -> Vec<serde_json::Value> {
    let lines: Vec<&str> = text.lines().collect();
    let sep = lines.iter().position(|line| {
        let t = line.trim();
        t.len() >= 20 && t.chars().all(|c| c == '-')
    });
    let Some(sep) = sep else { return Vec::new() };
    if sep == 0 {
        return Vec::new();
    }

    // Column start offsets: beginning of the line or after a run of 2+ spaces.
    let header: Vec<char> = lines[sep - 1].chars().collect();
    let mut starts: Vec<usize> = Vec::new();
    let mut in_word = false;
    let mut spaces = 0usize;
    for (idx, ch) in header.iter().enumerate() {
        if *ch == ' ' {
            spaces += 1;
            in_word = false;
        } else {
            if !in_word && (idx == 0 || spaces >= 2) {
                starts.push(idx);
            }
            in_word = true;
            spaces = 0;
        }
    }
    if starts.len() < 4 {
        return Vec::new();
    }

    let mut updates: Vec<serde_json::Value> = Vec::new();
    for line in lines.iter().skip(sep + 1) {
        if line.trim().is_empty() {
            continue;
        }
        let chars: Vec<char> = line.chars().collect();
        let field = |k: usize| -> String {
            let s = starts[k];
            let e = starts.get(k + 1).copied().unwrap_or(chars.len());
            if s >= chars.len() {
                return String::new();
            }
            chars[s..e.min(chars.len())]
                .iter()
                .collect::<String>()
                .trim()
                .to_string()
        };
        let name = field(0);
        let id = field(1);
        let version = field(2);
        let available = field(3);
        let source = field(4);

        if id.is_empty() {
            // Wrapped name: append to the previous entry.
            if !name.is_empty() {
                if let Some(last) = updates.last_mut() {
                    let old = last["name"].as_str().unwrap_or("").to_string();
                    last["name"] = serde_json::Value::String(format!("{old} {name}"));
                }
            }
            continue;
        }
        if name.is_empty() {
            continue;
        }
        updates.push(serde_json::json!({
            "name": name,
            "id": id,
            "version": version,
            "available": available,
            "source": source,
        }));
    }
    updates
}

/// Upgrade a single application via the platform package manager.
///
/// Windows: `winget upgrade --id <id> --exact --silent`. macOS: opens the App
/// Store updates page or installs a signed Sparkle update. Linux: apt, dnf,
/// zypper, pacman, flatpak or snap depending on the source. Returns
/// `{ success, pending?, output? }`; failures reject the IPC call so the UI can
/// report them.
#[tauri::command]
pub(crate) async fn run_app_update(id: String, source: String) -> JsonResult {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let mut cmd = std::process::Command::new("winget");
            cmd.args([
                "upgrade",
                "--id",
                &id,
                "--exact",
                "--silent",
                "--include-unknown",
                "--accept-package-agreements",
                "--accept-source-agreements",
                "--disable-interactivity",
            ]);
            let src = source.trim();
            if !src.is_empty() {
                cmd.args(["--source", src]);
            }
            cmd.creation_flags(CREATE_NO_WINDOW);
            match cmd.output() {
                Ok(o) => {
                    let stdout = String::from_utf8_lossy(&o.stdout).trim().to_string();
                    let stderr = String::from_utf8_lossy(&o.stderr).trim().to_string();
                    // winget reports "no applicable update" as a failure exit
                    // code; for our purposes the package is already current.
                    let no_update = stdout.to_lowercase().contains("no applicable update")
                        || stdout.to_lowercase().contains("no available upgrade")
                        || stdout.to_lowercase().contains("no newer package versions");
                    if o.status.success() || no_update {
                        JsonResult::ok(serde_json::json!({
                            "success": true,
                            "output": stdout,
                        }))
                    } else {
                        JsonResult::ok(serde_json::json!({
                            "success": false,
                            "code": o.status.code(),
                            "output": stdout,
                            "error": if stderr.is_empty() { stdout } else { stderr },
                        }))
                    }
                }
                Err(e) => JsonResult::ok(serde_json::json!({
                    "success": false,
                    "error": format!("winget is not available: {e}"),
                })),
            }
        }

        #[cfg(any(target_os = "macos", target_os = "linux"))]
        {
            match crate::cmds::apps::platform_run_update(&id, &source) {
                Ok(data) => JsonResult::ok(data),
                Err(error) => JsonResult::err(error),
            }
        }

        #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
        {
            let _ = (id, source);
            JsonResult::ok(serde_json::json!({
                "success": false,
                "error": "Unsupported platform",
            }))
        }
    })
    .await
    .unwrap_or_else(|e| JsonResult::err(format!("Update failed: {e}")))
}
