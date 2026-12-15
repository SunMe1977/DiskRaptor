//! uninstall - extracted from cmds/system.rs (contiguous slice, no behavior change).
use super::*;
use crate::{state::DiskRaptorError, JsonResult};

#[cfg(target_os = "windows")]
pub(super) fn win_hidden(cmd: &str, args: &[&str]) -> std::io::Result<std::process::ExitStatus> {
    // Installers/uninstallers legitimately run for minutes; 10 minutes is a
    // ceiling against a wedged helper, not an expected duration.
    crate::proc::run_bounded_status(cmd, args, std::time::Duration::from_secs(600))
}

/// Run PowerShell hidden and capture stdout. Errors include stderr so the UI
/// can show why an uninstall was rejected instead of silently doing nothing.
#[cfg(target_os = "windows")]
pub(super) fn run_powershell(script: &str) -> Result<String, String> {
    let out = crate::proc::run_bounded_output(
        "powershell.exe",
        &[
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ],
        &[],
        std::time::Duration::from_secs(120),
    )
    .ok_or_else(|| "PowerShell failed to start or timed out".to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        // PowerShell adds multi-line position/category noise; the first line
        // carries the actual reason and fits the status bar/toast.
        let first_line = stderr
            .lines()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("")
            .trim()
            .to_string();
        Err(if first_line.is_empty() {
            format!("PowerShell exit code {:?}", out.status.code())
        } else {
            first_line
        })
    }
}

#[cfg(target_os = "windows")]
pub(super) fn ps_single_quote(value: &str) -> String {
    value.replace('\'', "''")
}

/// Extract the `{GUID}` from an MsiExec UninstallString.
#[cfg(target_os = "windows")]
pub(super) fn msiexec_guid(command: &str) -> Option<String> {
    let start = command.find('{')?;
    let rest = &command[start..];
    let end = rest.find('}')?;
    let candidate = &rest[..=end];
    if candidate.len() == 38 && candidate.chars().filter(|c| *c == '-').count() == 4 {
        Some(candidate.to_string())
    } else {
        None
    }
}

/// True while the entry is still present. The exact registry key from the list
/// is preferred: two products can share a DisplayName, and matching by name
/// would then report a false failure after a successful uninstall.
#[cfg(target_os = "windows")]
pub(super) fn uninstall_entry_exists(registry_key: Option<&str>, name: &str) -> bool {
    use winreg::enums::*;
    use winreg::RegKey;
    if let Some(key_path) = registry_key.filter(|key| !key.is_empty()) {
        if let Some((hive, path)) = key_path.split_once('\\') {
            let root = match hive {
                "HKLM" => RegKey::predef(HKEY_LOCAL_MACHINE),
                "HKCU" => RegKey::predef(HKEY_CURRENT_USER),
                _ => return uninstall_entry_exists(None, name),
            };
            return root.open_subkey(path).is_ok();
        }
    }
    let target = name.to_lowercase();
    let roots = [
        (
            RegKey::predef(HKEY_LOCAL_MACHINE),
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            RegKey::predef(HKEY_LOCAL_MACHINE),
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            RegKey::predef(HKEY_CURRENT_USER),
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
    ];
    for (root, path) in roots {
        if let Ok(key) = root.open_subkey(path) {
            for subkey_name in key.enum_keys().flatten() {
                if let Ok(subkey) = key.open_subkey(&subkey_name) {
                    let display: String = subkey.get_value("DisplayName").unwrap_or_default();
                    if display.to_lowercase() == target {
                        return true;
                    }
                }
            }
        }
    }
    false
}

/// Fast installed check via the per-user AppModel package repository. Falls
/// back to PowerShell when the repository key is unavailable.
#[cfg(target_os = "windows")]
pub(super) fn store_package_in_repository(name: &str) -> Option<bool> {
    use winreg::enums::*;
    use winreg::RegKey;
    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(
            r"SOFTWARE\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages",
        )
        .ok()?;
    let prefix = format!("{name}_");
    Some(
        key.enum_keys()
            .flatten()
            .any(|pkg| pkg.starts_with(&prefix)),
    )
}

#[cfg(target_os = "windows")]
pub(super) fn store_app_installed(name: &str) -> bool {
    if let Some(installed) = store_package_in_repository(name) {
        return installed;
    }
    let script = format!(
        "if (Get-AppxPackage -Name '{}' -ErrorAction SilentlyContinue) {{ 'yes' }} else {{ 'no' }}",
        ps_single_quote(name)
    );
    matches!(run_powershell(&script), Ok(out) if out.eq_ignore_ascii_case("yes"))
}

/// Store apps are MSIX packages; Remove-AppxPackage removes them per user and
/// needs no elevation for normally installed Store apps.
#[cfg(target_os = "windows")]
pub(super) fn uninstall_store_app(name: &str) -> Result<(), String> {
    let script = format!(
        "$ErrorActionPreference='Stop'; \
         $pkgs = Get-AppxPackage -Name '{}' -ErrorAction SilentlyContinue; \
         if (-not $pkgs) {{ throw 'Store app is not installed' }}; \
         $pkgs | ForEach-Object {{ Remove-AppxPackage -Package $_.PackageFullName }}",
        ps_single_quote(name)
    );
    run_powershell(&script).map(|_| ())
}

/// Windows Installer treats 3010/1641 as "removed successfully, reboot
/// pending". They must not be mistaken for failures.
#[cfg(target_os = "windows")]
pub(super) fn msi_success(code: Option<i32>) -> bool {
    matches!(code, Some(0) | Some(3010) | Some(1641))
}

/// MSI: attempt a silent per-user removal first, then retry elevated for
/// per-machine packages. Without the retry every HKLM app would fail silently.
#[cfg(target_os = "windows")]
pub(super) fn uninstall_msi(guid: &str) -> Result<(), String> {
    if let Ok(status) = win_hidden("msiexec.exe", &["/x", guid, "/qn", "/norestart"]) {
        if msi_success(status.code()) {
            return Ok(());
        }
    }
    let script = format!(
        "$p = Start-Process -FilePath 'msiexec.exe' \
         -ArgumentList '/x {} /qn /norestart' -Verb RunAs -Wait -PassThru; \
         if ($p.ExitCode -eq 0 -or $p.ExitCode -eq 3010 -or $p.ExitCode -eq 1641) {{ exit 0 }}; \
         exit $p.ExitCode",
        guid
    );
    run_powershell(&script).map(|_| ())
}

/// Split `"C:\path\app.exe" /arg` into the executable and its arguments.
#[cfg(target_os = "windows")]
pub(super) fn split_uninstall_command(command: &str) -> Option<(String, String)> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(stripped) = trimmed.strip_prefix('"') {
        let end = stripped.find('"')?;
        Some((
            stripped[..end].to_string(),
            stripped[end + 1..].trim().to_string(),
        ))
    } else {
        let end = trimmed.find(char::is_whitespace).unwrap_or(trimmed.len());
        Some((
            trimmed[..end].to_string(),
            trimmed[end..].trim().to_string(),
        ))
    }
}

#[cfg(target_os = "windows")]
pub(super) fn contains_ascii(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty() && haystack.windows(needle.len()).any(|part| part == needle)
}

#[cfg(target_os = "windows")]
pub(super) fn contains_utf16(haystack: &[u8], needle: &str) -> bool {
    let encoded: Vec<u8> = needle
        .encode_utf16()
        .flat_map(|unit| unit.to_le_bytes())
        .collect();
    contains_ascii(haystack, &encoded)
}

#[cfg(target_os = "windows")]
pub(super) fn read_file_prefix(path: &str, limit: u64) -> Option<Vec<u8>> {
    use std::io::Read;
    let file = std::fs::File::open(path).ok()?;
    let mut data = Vec::new();
    file.take(limit).read_to_end(&mut data).ok()?;
    Some(data)
}

/// NsisMultiUser keeps the install directory in an unsuffixed key
/// (`...\Uninstall\App`) while the per-user uninstall entry lives under
/// `...\Uninstall\App (current user)`. Some installers fail to write the
/// base key; the uninstaller then reports "no installation" and exits 0
/// without removing anything. Repair that metadata before launching it.
#[cfg(target_os = "windows")]
pub(super) fn repair_nsis_current_user_install_key(registry_key: &str, command: &str) {
    use winreg::enums::*;
    use winreg::RegKey;

    let Some((hive, path)) = registry_key.split_once('\\') else {
        return;
    };
    if !hive.eq_ignore_ascii_case("HKCU") {
        return;
    }
    let Some(base_path) = path.strip_suffix(" (current user)") else {
        return;
    };
    if base_path.is_empty() || !base_path.to_ascii_lowercase().contains("\\uninstall\\") {
        return;
    }
    let Some((exe, _)) = split_uninstall_command(command) else {
        return;
    };
    // The NSIS signature is in the PE manifest near the start. Avoid reading
    // large installers in full just to identify the framework.
    let Some(data) = read_file_prefix(&exe, 1024 * 1024) else {
        return;
    };
    if !contains_ascii(&data, b"Nullsoft Install System") && !contains_ascii(&data, b"NSIS") {
        return;
    }
    let Some(dir) = std::path::Path::new(&exe).parent() else {
        return;
    };
    let dir = dir.to_string_lossy().trim_end_matches('\\').to_string();
    if dir.is_empty() {
        return;
    }
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let Ok((key, _)) = root.create_subkey(base_path) else {
        return;
    };
    let existing: String = key.get_value("InstallLocation").unwrap_or_default();
    if existing.trim().is_empty() {
        let _ = key.set_value("InstallLocation", &dir);
    }
}

/// Many uninstallers only remove anything in their quiet mode. The registry
/// often has no QuietUninstallString (DBeaver is one example), so detect the
/// common installer frameworks from the uninstaller binary and add the flag.
#[cfg(target_os = "windows")]
pub(super) fn add_silent_switch(command: &str) -> String {
    let lower = command.to_ascii_lowercase();
    let already_quiet = lower.split_whitespace().any(|arg| {
        matches!(
            arg,
            "/s" | "/silent" | "/verysilent" | "/quiet" | "-q" | "--silent"
        )
    });
    if already_quiet {
        return command.to_string();
    }
    let Some((exe, _args)) = split_uninstall_command(command) else {
        return command.to_string();
    };
    let Ok(data) = std::fs::read(&exe) else {
        return command.to_string();
    };
    if contains_ascii(&data, b"Nullsoft Install System") || contains_ascii(&data, b"NSIS") {
        return format!("{command} /S");
    }
    if contains_ascii(&data, b"Inno Setup") || contains_utf16(&data, "Inno Setup") {
        return format!("{command} /VERYSILENT /SUPPRESSMSGBOXES /NORESTART");
    }
    if contains_ascii(&data, b"install4j") || contains_utf16(&data, "install4j") {
        return format!("{command} -q");
    }
    command.to_string()
}

#[cfg(target_os = "windows")]
pub(super) fn uninstall_command(command: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let command = add_silent_switch(command);
    // raw_arg is required here: std quoting would turn `"C:\...\app.exe" /S`
    // into a string cmd.exe cannot resolve.
    match std::process::Command::new("cmd.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .raw_arg(format!("/C {command}"))
        .status()
    {
        Ok(status) if status.success() || msi_success(status.code()) => Ok(()),
        Ok(status) => Err(format!("Uninstaller exited with code {:?}", status.code())),
        Err(e) => Err(format!("Failed to execute uninstaller: {e}")),
    }
}

/// Run only the uninstaller elevated, so the rest of DiskRaptor keeps its
/// state. Windows shows the normal UAC prompt.
#[cfg(target_os = "windows")]
pub(super) fn uninstall_command_elevated(command: &str) -> Result<(), String> {
    let command = add_silent_switch(command);
    let Some((exe, args)) = split_uninstall_command(&command) else {
        return Err("Could not parse the uninstall command.".to_string());
    };
    if !std::path::Path::new(&exe).is_file() {
        return Err(format!("Uninstaller not found: {exe}"));
    }
    let arguments = if args.is_empty() {
        String::new()
    } else {
        format!(" -ArgumentList '{}'", ps_single_quote(&args))
    };
    let script = format!(
        "$p = Start-Process -FilePath '{}'{} -Verb RunAs -Wait -PassThru; \
         if ($p.ExitCode -eq 0 -or $p.ExitCode -eq 3010 -or $p.ExitCode -eq 1641) {{ exit 0 }}; \
         exit $p.ExitCode",
        ps_single_quote(&exe),
        arguments
    );
    run_powershell(&script).map(|_| ())
}
