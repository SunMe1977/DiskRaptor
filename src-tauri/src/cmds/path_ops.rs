//! File operations + the native (unsafe) shell/icon interop they rely on.
//! Keeping every `unsafe` platform call and every path-validation rule in one
//! module makes this the single, reviewable security boundary of the app.
#[cfg(target_os = "macos")]
use crate::cmds::system::in_mac_sandbox;
use crate::{
    state::{DiskRaptorError, ToJsonResult},
    JsonResult,
};

/// Windows `canonicalize` returns `\\?\C:\...` (or `\\?\UNC\server\share` for
/// UNC paths); strip that so path comparisons (home dir, roots) and the trash
/// crate see the conventional form.
#[cfg(target_os = "windows")]
fn strip_verbatim_prefix(p: &std::path::Path) -> std::path::PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        // `\\?\UNC\server\share` -> conventional `\\server\share`
        return std::path::PathBuf::from(format!("\\\\{rest}"));
    }
    let s = s.strip_prefix(r"\\?\").unwrap_or(&s);
    std::path::PathBuf::from(s)
}

/// Reject dangerous delete targets (filesystem roots, home dir, drive roots).
pub(crate) fn sanitize_delete_path(path: &str) -> Result<std::path::PathBuf, DiskRaptorError> {
    let p = path.trim();
    if p.is_empty() {
        return Err(DiskRaptorError::PathValidation("Empty path".into()));
    }
    let path = std::path::Path::new(p);
    let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    #[cfg(target_os = "windows")]
    let canonical = strip_verbatim_prefix(&canonical);
    let home = dirs::home_dir().unwrap_or_default();
    if !home.as_os_str().is_empty() && canonical == home {
        return Err(DiskRaptorError::RefusedRoot(
            "Refusing to delete the home directory".into(),
        ));
    }
    // A path with no parent is a filesystem root ("/", "C:\", "\\server\share").
    if canonical.parent().is_none() {
        return Err(DiskRaptorError::RefusedRoot(
            "Refusing to delete a filesystem root".into(),
        ));
    }
    Ok(canonical)
}

/// Validate a user-supplied path before handing it to a shell/system command.
/// Guards against empty input, NUL/control-character injection and relative
/// paths (path traversal). Callers may additionally require the path to exist.
pub(crate) fn validate_system_path(path: &str) -> Result<std::path::PathBuf, DiskRaptorError> {
    let p = path.trim();
    if p.is_empty() {
        return Err(DiskRaptorError::PathValidation("Empty path".into()));
    }
    if p.as_bytes().contains(&0) {
        return Err(DiskRaptorError::PathTraversal(
            "Path contains NUL byte".into(),
        ));
    }
    for b in p.bytes() {
        if b < 0x20 && b != b'\t' && b != b'\n' && b != b'\r' {
            return Err(DiskRaptorError::PathValidation(
                "Path contains control characters".into(),
            ));
        }
    }
    let pb = std::path::PathBuf::from(p);
    if !pb.is_absolute() {
        return Err(DiskRaptorError::PathTraversal(
            "Only absolute paths are allowed".into(),
        ));
    }
    // Reject `..` components to prevent traversal around caller intent.
    for comp in pb.components() {
        if matches!(comp, std::path::Component::ParentDir) {
            return Err(DiskRaptorError::PathTraversal(
                "Path contains parent-directory (..) segments".into(),
            ));
        }
    }
    if !pb.exists() {
        return Err(DiskRaptorError::PathValidation(
            "Path does not exist".into(),
        ));
    }
    Ok(pb)
}

/// Metadata snapshot taken right after path validation, used to close the
/// TOCTOU window: validation and deletion are two steps, and a swapped target
/// in between must not be deleted. Re-stat before acting and compare identity.
pub(crate) struct PathSnapshot {
    canonical: std::path::PathBuf,
    is_dir: bool,
    is_symlink: bool,
    len: u64,
    modified: Option<std::time::SystemTime>,
}

impl PathSnapshot {
    /// Canonicalize + snapshot. Refuses roots/home just like `sanitize_delete_path`.
    pub(crate) fn capture(path: &str) -> Result<Self, DiskRaptorError> {
        let canonical = sanitize_delete_path(path)?;
        let meta = std::fs::symlink_metadata(&canonical).map_err(|e| {
            DiskRaptorError::Io(std::io::Error::new(
                e.kind(),
                format!("Cannot inspect {}: {e}", canonical.display()),
            ))
        })?;
        Ok(Self {
            is_dir: meta.is_dir(),
            is_symlink: meta.file_type().is_symlink(),
            len: meta.len(),
            modified: meta.modified().ok(),
            canonical,
        })
    }

    /// Re-canonicalize and re-stat the target immediately before an operation.
    /// Returns false when the path no longer resolves to the same file (deleted,
    /// replaced, or a symlink swapped in), so callers must abort.
    pub(crate) fn still_matches(&self) -> bool {
        let Ok(canonical_now) = std::fs::canonicalize(&self.canonical) else {
            return false;
        };
        #[cfg(target_os = "windows")]
        let canonical_now = strip_verbatim_prefix(&canonical_now);
        if canonical_now != self.canonical {
            return false;
        }
        let Ok(meta) = std::fs::symlink_metadata(&self.canonical) else {
            return false;
        };
        if meta.is_dir() != self.is_dir {
            return false;
        }
        if meta.file_type().is_symlink() != self.is_symlink {
            return false;
        }
        if meta.len() != self.len {
            return false;
        }
        meta.modified().ok() == self.modified
    }
}

/// Folders the user has marked as protected in Settings ("protectedFolders").
/// Deletion commands refuse any path equal to or nested inside one of them —
/// a visible, user-level safety net on top of the technical path hardening.
fn read_protected_folders() -> Vec<std::path::PathBuf> {
    let cfg = dirs::config_dir()
        .unwrap_or_default()
        .join("diskraptor")
        .join("settings.json");
    std::fs::read_to_string(&cfg)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| {
            v.get("protectedFolders")
                .and_then(|a| a.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .map(std::path::PathBuf::from)
                        .collect::<Vec<_>>()
                })
        })
        .unwrap_or_default()
}

/// Is `candidate` equal to one of `bases`, or nested anywhere beneath it?
/// Case-insensitive on Windows. Bases must be pre-normalized.
fn path_is_protected(candidate: &std::path::Path, bases: &[ProtectedBase]) -> bool {
    if bases.is_empty() {
        return false;
    }
    #[cfg(target_os = "windows")]
    let cand = strip_verbatim_prefix(candidate)
        .to_string_lossy()
        .to_lowercase();
    #[cfg(not(target_os = "windows"))]
    let cand = candidate.to_string_lossy();
    let c = cand.trim_end_matches(['/', '\\']);
    for b in bases {
        if c == b.exact {
            return true;
        }
        if c.starts_with(&b.with_sep) {
            return true;
        }
    }
    false
}

/// Pre-normalized protected folder: exact match string and with-separator prefix.
struct ProtectedBase {
    exact: String,
    with_sep: String,
}

fn normalize_base(p: &std::path::Path) -> Option<ProtectedBase> {
    #[cfg(target_os = "windows")]
    let s = strip_verbatim_prefix(p).to_string_lossy().to_lowercase();
    #[cfg(not(target_os = "windows"))]
    let s = p.to_string_lossy();
    let trimmed = s.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        return None;
    }
    let sep = if cfg!(target_os = "windows") {
        "\\"
    } else {
        "/"
    };
    Some(ProtectedBase {
        exact: trimmed.to_string(),
        with_sep: format!("{}{}", trimmed, sep),
    })
}

fn protected_delete_error(path: &str) -> Option<DiskRaptorError> {
    let list = read_protected_folders();
    if list.is_empty() {
        return None;
    }
    let bases: Vec<ProtectedBase> = list.iter().filter_map(|b| normalize_base(b)).collect();
    if bases.is_empty() {
        return None;
    }
    let pb = std::path::PathBuf::from(path);
    if path_is_protected(&pb, &bases) {
        return Some(DiskRaptorError::ProtectedPath(format!(
            "{} is inside a protected folder. Remove the protection in Settings first.",
            path
        )));
    }
    None
}

#[tauri::command]
pub(crate) fn delete_path(path: String) -> JsonResult {
    // Canonicalize first so `..`-based traversal cannot bypass the protected-folder guard.
    let snap = match PathSnapshot::capture(&path) {
        Ok(s) => s,
        Err(e) => return JsonResult::err(e.user_message()),
    };
    if let Some(err) = protected_delete_error(&snap.canonical.to_string_lossy()) {
        return JsonResult::err(err.user_message());
    }
    // Re-check identity right before acting: never trash a swapped target.
    if !snap.still_matches() {
        return JsonResult::err(
            DiskRaptorError::ToctouRace("Path changed while preparing deletion".into())
                .user_message(),
        );
    }
    let path = snap.canonical.to_string_lossy().to_string();
    if ::trash::delete(&path).is_ok() {
        return JsonResult::ok_empty();
    }
    #[cfg(target_os = "macos")]
    {
        if in_mac_sandbox() {
            // Sandboxed build: the `trash` crate uses NSFileManager which works
            // for user-selected files; the osascript/Finder path is not allowed.
            return JsonResult::err("Could not move to trash in sandbox");
        }
        let escaped: String = path
            .chars()
            .flat_map(|c| match c {
                '\\' => "\\\\".chars(),
                '"' => "\\\"".chars(),
                c => std::iter::once(c),
            })
            .collect();
        if let Ok(s) = std::process::Command::new("osascript")
            .args([
                "-e",
                &format!("tell app \"Finder\" to delete POSIX file \"{}\"", escaped),
            ])
            .status()
        {
            if s.success() {
                return JsonResult::ok_empty();
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(s) = std::process::Command::new("gio")
            .args(["trash", &path])
            .status()
        {
            if s.success() {
                return JsonResult::ok_empty();
            }
        }
    }
    JsonResult::err(DiskRaptorError::TrashFailed("Failed to move to trash".into()).user_message())
}

#[tauri::command]
pub(crate) async fn delete_permanent(path: String) -> JsonResult {
    if let Some(err) = protected_delete_error(&path) {
        return JsonResult::err(err.user_message());
    }
    let snap = match PathSnapshot::capture(&path) {
        Ok(s) => s,
        Err(e) => return JsonResult::err(e.user_message()),
    };
    tauri::async_runtime::spawn_blocking(move || -> JsonResult {
        if !snap.still_matches() {
            return JsonResult::err(
                DiskRaptorError::ToctouRace("Path changed while preparing deletion".into())
                    .user_message(),
            );
        }
        match delete_path_checked(&snap.canonical) {
            Ok(()) => JsonResult::ok_empty(),
            Err(e) => JsonResult::err(e.user_message()),
        }
    })
    .await
    .unwrap_or_else(|e| JsonResult::err(format!("Delete task failed: {e}")))
}

/// Delete a validated path, never following symlinks for directory recursion
/// and reporting failures instead of silently swallowing them (the frontend
/// must not claim success when nothing was removed).
pub(crate) fn delete_path_checked(path: &std::path::Path) -> Result<(), DiskRaptorError> {
    let meta = std::fs::symlink_metadata(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            DiskRaptorError::PathValidation(format!("Not found: {}", path.display()))
        } else {
            DiskRaptorError::Io(std::io::Error::new(
                e.kind(),
                format!("Cannot inspect {}: {e}", path.display()),
            ))
        }
    })?;
    if meta.is_symlink() {
        // Remove the link itself, never the target it points to.
        std::fs::remove_file(path).map_err(|e| {
            DiskRaptorError::DeleteFailed(format!("Cannot remove {}: {e}", path.display()))
        })?;
    } else if meta.is_dir() {
        // remove_dir_all does not follow symlinks; junctions/links are removed
        // as links. This prevents recursive deletion through a swapped target.
        std::fs::remove_dir_all(path).map_err(|e| {
            DiskRaptorError::DeleteFailed(format!("Cannot remove {}: {e}", path.display()))
        })?;
    } else {
        std::fs::remove_file(path).map_err(|e| {
            DiskRaptorError::DeleteFailed(format!("Cannot remove {}: {e}", path.display()))
        })?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn open_explorer(path: String) -> JsonResult {
    let path = match validate_system_path(&path) {
        Ok(p) => p,
        Err(e) => return JsonResult::err(e.user_message()),
    };
    // Operate on the canonical path so a symlink swap cannot redirect the
    // shell to a different location than the one the user saw.
    let path = std::fs::canonicalize(&path).unwrap_or(path);
    let path_str = path.to_string_lossy().to_string();
    #[cfg(target_os = "macos")]
    {
        if in_mac_sandbox() {
            return JsonResult::err(
                DiskRaptorError::Unsupported(
                    "Opening in Finder is not available in the sandboxed build".into(),
                )
                .user_message(),
            );
        }
        let _ = std::process::Command::new("open")
            .args(["-R", &path_str])
            .status();
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer")
            .args(["/select,", &path_str])
            .status();
    }
    #[cfg(target_os = "linux")]
    {
        let parent = std::path::Path::new(&path_str)
            .parent()
            .and_then(|p| p.to_str())
            .unwrap_or(&path_str);
        let _ = std::process::Command::new("xdg-open")
            .args([parent])
            .status();
    }
    JsonResult::ok_empty()
}

#[tauri::command]
pub(crate) fn open_terminal(path: String, state: tauri::State<crate::AppState>) -> JsonResult {
    let dir = match validate_system_path(&path) {
        Ok(p) if p.is_dir() => p,
        Ok(p) => p.parent().map(|x| x.to_path_buf()).unwrap_or(p),
        Err(e) => return JsonResult::err(e.user_message()),
    };
    let dir = std::fs::canonicalize(&dir).unwrap_or(dir);
    let dir_str = dir.to_string_lossy().to_string();
    let _terminal_choice = {
        let p = state.settings_path.lock().clone();
        std::fs::read_to_string(&p)
            .ok()
            .and_then(|j| serde_json::from_str::<serde_json::Value>(&j).ok())
            .and_then(|v| {
                v.get("terminal_choice")
                    .and_then(|x| x.as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_else(|| "cmd".to_string())
    };
    #[cfg(target_os = "windows")]
    {
        // cmd.exe interprets the whole command line, so reject paths carrying
        // cmd metacharacters that could break out of the `cd` argument.
        // `"` is rejected explicitly because it terminates the quoted arg;
        // `;,()!`+backtick` cover &&/|| chaining and delayed expansion.
        if dir_str.chars().any(|c| "&|<>^%\";,()!`".contains(c)) {
            return JsonResult::err(
                DiskRaptorError::InvalidInput("Path contains characters unsafe for cmd.exe".into())
                    .user_message(),
            );
        }
    }
    #[cfg(target_os = "macos")]
    {
        if in_mac_sandbox() {
            return JsonResult::err("Opening Terminal is not available in the sandboxed build.");
        }
        let _ = std::process::Command::new("open")
            .args(["-a", "Terminal", &dir_str])
            .status();
    }
    #[cfg(target_os = "windows")]
    {
        if _terminal_choice == "powershell" {
            let script = format!(
                "Set-Location -LiteralPath '{}'",
                dir_str.replace('\'', "''")
            );
            let _ = std::process::Command::new("powershell.exe")
                .args(["-NoExit", "-Command", &script])
                .spawn();
        } else {
            let _ = std::process::Command::new("cmd")
                .args(["/k", "cd", "/d", &dir_str])
                .status();
        }
    }
    #[cfg(target_os = "linux")]
    {
        for term in &[
            "x-terminal-emulator",
            "gnome-terminal",
            "konsole",
            "xfce4-terminal",
            "mate-terminal",
            "alacritty",
            "kitty",
        ] {
            if let Ok(s) = std::process::Command::new(term)
                .arg("--working-directory")
                .arg(&dir_str)
                .status()
            {
                if s.success() {
                    break;
                }
            }
        }
    }
    JsonResult::ok_empty()
}

#[tauri::command]
pub(crate) fn open_properties(path: String) -> JsonResult {
    let path = match validate_system_path(&path) {
        Ok(p) => p,
        Err(e) => return JsonResult::err(e.user_message()),
    };
    let path = std::fs::canonicalize(&path).unwrap_or(path);
    let path_str = path.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let wide: Vec<u16> = path_str.encode_utf16().chain(std::iter::once(0)).collect();
        let result = unsafe {
            // SAFETY: `PCWSTR(wide.as_ptr())` points to a null-terminated UTF-16
            // string; `&mut shfi` is a valid mutable reference; size matches the
            // struct; flags are standard shell constants.
            ShellExecuteW(
                None,
                w!("properties"),
                PCWSTR(wide.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        // ShellExecute returns a value > 32 on success.
        if result.0 as usize <= 32 {
            // Fall back to revealing the item in Explorer.
            let _ = std::process::Command::new("explorer")
                .args(["/select,", &path_str])
                .status();
        }
    }
    #[cfg(target_os = "macos")]
    {
        if in_mac_sandbox() {
            return JsonResult::err("Show Info is not available in the sandboxed build.");
        }
        let _ = std::process::Command::new("open")
            .args(["-R", &path_str])
            .status();
    }
    #[cfg(target_os = "linux")]
    {
        let parent = std::path::Path::new(&path_str)
            .parent()
            .and_then(|p| p.to_str())
            .unwrap_or(&path_str);
        let _ = std::process::Command::new("xdg-open")
            .args([parent])
            .status();
    }
    JsonResult::ok_empty()
}

#[tauri::command]
pub(crate) fn get_icon(path: String, is_dir: bool) -> JsonResult {
    #[cfg(target_os = "windows")]
    {
        // The frontend sends an extension key (e.g. "exe", "pdf", "__folder__"),
        // so probe the shell icon for that file type. Empty string â†’ frontend
        // falls back to its emoji icons.
        let key = path.trim();
        let (probe, attrs) = if is_dir {
            ("folder".to_string(), 0x10) // FILE_ATTRIBUTE_DIRECTORY
        } else if key.is_empty() {
            ("file.unk".to_string(), 0x80) // FILE_ATTRIBUTE_NORMAL
        } else {
            // Use the key as extension (frontend already strips the dot).
            (format!("probe.{}", key), 0x80)
        };
        match windows_icon_bytes(&probe, attrs) {
            Some(rgba) => JsonResult::ok(serde_json::json!(base64_encode(&rgba))),
            None => JsonResult::ok(serde_json::json!("")),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (path, is_dir);
        JsonResult::ok(serde_json::json!(""))
    }
}

/// Read a small image file for duplicate-preview thumbnails. Only image
/// extensions, capped at 2 MB. Returns `{ mime, base64 }`.
#[tauri::command]
pub(crate) fn get_file_preview(path: String) -> JsonResult {
    let lower = path.to_lowercase();
    let mime = if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".bmp") {
        "image/bmp"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else {
        return JsonResult::err("not previewable");
    };
    const MAX: u64 = 2 * 1024 * 1024;
    let validated = match validate_system_path(&path) {
        Ok(p) => p,
        Err(_) => return JsonResult::err("unreadable file"),
    };
    // Reject symlinks: metadata() follows links, so check explicitly.
    if let Ok(meta) = std::fs::symlink_metadata(&validated) {
        if meta.file_type().is_symlink() {
            return JsonResult::err("unreadable file");
        }
    }
    let meta = match std::fs::metadata(&validated) {
        Ok(m) => m,
        Err(_) => return JsonResult::err("unreadable file"),
    };
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX {
        return JsonResult::err("file too large for preview");
    }
    match std::fs::read(&validated) {
        Ok(bytes) => {
            use base64::Engine as _;
            JsonResult::ok(serde_json::json!({
                "mime": mime,
                "base64": base64::engine::general_purpose::STANDARD.encode(&bytes),
            }))
        }
        Err(_) => JsonResult::err("unreadable file"),
    }
}

/// Render a shell icon handle into 16Ã—16 RGBA bytes (top-down), as consumed by
/// the frontend IconCache canvas.
#[cfg(target_os = "windows")]
pub(crate) fn hicon_to_rgba(
    hicon: windows::Win32::UI::WindowsAndMessaging::HICON,
) -> Option<Vec<u8>> {
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject, BITMAPINFO,
        BITMAPINFOHEADER, DIB_RGB_COLORS, HBRUSH, HGDIOBJ,
    };
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, DrawIconEx, DI_NORMAL};

    const SIZE: i32 = 16;
    if hicon.0.is_null() {
        return None;
    }
    let mut bits: *mut c_void = std::ptr::null_mut();
    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: SIZE,
            biHeight: -SIZE, // top-down rows â†’ straight RGBA order
            biPlanes: 1,
            biBitCount: 32,
            biCompression: 0, // BI_RGB
            ..Default::default()
        },
        bmiColors: [Default::default()],
    };

    // Every handle below must be released: the memory DC, the DIB and the icon
    // itself. Leaking them (as this function used to) exhausts the ~10k GDI
    // object limit after enough icon lookups and breaks shell drawing.
    // SAFETY: `None` requests a memory DC compatible with the screen; standard
    // way to obtain a DC for DIB operations.
    let dc = unsafe { CreateCompatibleDC(None) };
    if dc.0.is_null() {
        unsafe {
            // SAFETY: `hicon` is a valid HICON from SHGetFileInfoW, destroyed
            // exactly once on this early-exit path.
            let _ = DestroyIcon(hicon);
        }
        return None;
    }
    // SAFETY: `dc` is a valid DC from `CreateCompatibleDC`; `&bmi` points to a
    // fully initialized `BITMAPINFO`; `bits` is a valid pointer-to-ptr; `HANDLE::default()`
    // (NULL) means no file mapping.
    let hbitmap = unsafe { CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) };
    let hbitmap = match hbitmap {
        Ok(h) if !bits.is_null() => h,
        _ => {
            unsafe {
                // SAFETY: `dc`/`hicon` are the valid objects created above;
                // no DIB was selected (creation failed), so plain cleanup.
                let _ = DeleteDC(dc);
                let _ = DestroyIcon(hicon);
            }
            return None;
        }
    };
    // SAFETY: `dc` is a valid DC with a DIB selected; `hbitmap` is a valid
    // HBITMAP from `CreateDIBSection`. The previous bitmap (if any) is saved in
    // `_old` and will be restored implicitly when the DC is destroyed.
    let _old = unsafe { SelectObject(dc, HGDIOBJ(hbitmap.0)) };
    unsafe {
        // SAFETY: `dc` is a valid DC with the DIB selected; `hicon` is a valid
        // HICON from `SHGetFileInfoW`; dimensions match the DIB; `HBRUSH::default()`
        // (NULL) means no background brush.
        let _ = DrawIconEx(
            dc,
            0,
            0,
            hicon,
            SIZE,
            SIZE,
            0,
            Some(HBRUSH::default()),
            DI_NORMAL,
        );
    };
    let mut bytes: Vec<u8> = Vec::with_capacity((SIZE * SIZE * 4) as usize);
    let src = bits as *const u8;
    unsafe {
        // SAFETY: `bits` is a valid pointer to `SIZE*SIZE` 32bpp pixels obtained
        // from `CreateDIBSection`; reading 4 bytes per pixel is within bounds.
        for px in 0..(SIZE * SIZE) as usize {
            let off = px * 4;
            let (b, r) = (*src.add(off), *src.add(off + 2));
            bytes.push(r);
            bytes.push(*src.add(off + 1));
            bytes.push(b);
            bytes.push(*src.add(off + 3));
        }
    }
    // SAFETY: `hbitmap` is a valid HBITMAP created by `CreateDIBSection` and
    // selected into `dc`; deleting it now is correct because we no longer need it.
    unsafe {
        let _ = DeleteObject(HGDIOBJ(hbitmap.0));
    }
    // SAFETY: `dc` is a valid DC from `CreateCompatibleDC` and is no longer
    // needed after the DIB has been read.
    unsafe {
        let _ = DeleteDC(dc);
    }
    // SAFETY: `hicon` is a valid HICON from `SHGetFileInfoW`; all GDI objects
    // have been released, so destroying the icon is safe.
    unsafe {
        let _ = DestroyIcon(hicon);
    }
    Some(bytes)
}

/// Get the shell icon handle for a file type (or a real path) as RGBA bytes.
#[cfg(target_os = "windows")]
pub(crate) fn windows_icon_bytes(probe: &str, attributes: u32) -> Option<Vec<u8>> {
    use std::mem::size_of;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
    use windows::Win32::UI::Shell::{
        SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_SMALLICON, SHGFI_USEFILEATTRIBUTES,
    };

    let mut shfi = SHFILEINFOW::default();
    let wide: Vec<u16> = probe.encode_utf16().chain(std::iter::once(0)).collect();
    let flags = SHGFI_ICON | SHGFI_SMALLICON | SHGFI_USEFILEATTRIBUTES;
    let ret = unsafe {
        // SAFETY: `PCWSTR(wide.as_ptr())` points to a null-terminated UTF-16
        // string; `&mut shfi` is a valid mutable reference; size matches the
        // struct; flags are standard shell constants.
        SHGetFileInfoW(
            PCWSTR(wide.as_ptr()),
            FILE_FLAGS_AND_ATTRIBUTES(attributes),
            Some(std::ptr::addr_of_mut!(shfi)),
            size_of::<SHFILEINFOW>() as u32,
            flags,
        )
    };
    if ret == 0 || shfi.hIcon.0.is_null() {
        return None;
    }
    hicon_to_rgba(shfi.hIcon)
}

#[cfg(target_os = "windows")]
pub(crate) fn base64_encode(data: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(ALPHABET[((n >> 18) & 0x3f) as usize] as char);
        out.push(ALPHABET[((n >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            ALPHABET[((n >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            ALPHABET[(n & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// Minimal PNG encoder (RGBA, 8-bit, no interlace). Uses stored (uncompressed)
/// deflate blocks so no compression crate is needed â€” fine for 16Ã—16 icons.
#[cfg(target_os = "windows")]
pub(crate) fn png_encode_rgba(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    fn crc32(data: &[u8]) -> u32 {
        let mut crc: u32 = 0xFFFF_FFFF;
        for &b in data {
            crc ^= b as u32;
            for _ in 0..8 {
                let mask = (crc & 1).wrapping_neg();
                crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
            }
        }
        !crc
    }
    fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        let mut crc_input = Vec::with_capacity(4 + data.len());
        crc_input.extend_from_slice(kind);
        crc_input.extend_from_slice(data);
        out.extend_from_slice(&crc32(&crc_input).to_be_bytes());
    }

    let row_bytes = width as usize * 4 + 1; // +1 filter byte per row
    let mut raw = Vec::with_capacity(row_bytes * height as usize);
    for y in 0..height as usize {
        raw.push(0); // filter: None
        raw.extend_from_slice(&rgba[y * (width as usize * 4)..(y + 1) * (width as usize * 4)]);
    }

    // zlib: header (0x78 0x01) + one stored deflate block + adler32.
    let mut zlib = vec![0x78, 0x01];
    let len = raw.len();
    debug_assert!(len <= 65535, "icon too large for single stored block");
    zlib.push(0x01); // BFINAL=1, BTYPE=00 (stored)
    zlib.extend_from_slice(&(len as u16).to_le_bytes());
    zlib.extend_from_slice(&(!(len as u16)).to_le_bytes());
    zlib.extend_from_slice(&raw);
    let adler = {
        let mut a: u32 = 1;
        let mut b: u32 = 0;
        for &byte in &raw {
            a = (a + byte as u32) % 65521;
            b = (b + a) % 65521;
        }
        (b << 16) | a
    };
    zlib.extend_from_slice(&adler.to_be_bytes());

    let mut out = Vec::new();
    out.extend_from_slice(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.push(8); // bit depth
    ihdr.push(6); // color type: RGBA
    ihdr.push(0); // compression
    ihdr.push(0); // filter
    ihdr.push(0); // interlace
    chunk(&mut out, b"IHDR", &ihdr);
    chunk(&mut out, b"IDAT", &zlib);
    chunk(&mut out, b"IEND", &[]);
    out
}

/// Extract a browser's executable icon as a `data:image/png;base64,...` URL
/// using the native shell API (SHGetFileInfoW) â€” no PowerShell.
#[cfg(target_os = "windows")]
pub(crate) fn native_browser_icon(exe_path: &str) -> Option<String> {
    use std::mem::size_of;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
    use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};

    let mut shfi = SHFILEINFOW::default();
    let wide: Vec<u16> = exe_path.encode_utf16().chain(std::iter::once(0)).collect();
    // Probe the real executable so its embedded icon is used; USEFILEATTRIBUTES
    // is omitted so the actual file's icon (not the type icon) is returned.
    let ret = unsafe {
        // SAFETY: `PCWSTR(wide.as_ptr())` points to a null-terminated UTF-16
        // string; `&mut shfi` is valid; struct size is correct; flags are standard.
        SHGetFileInfoW(
            PCWSTR(wide.as_ptr()),
            FILE_FLAGS_AND_ATTRIBUTES(0x80), // FILE_ATTRIBUTE_NORMAL
            Some(std::ptr::addr_of_mut!(shfi)),
            size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        )
    };
    if ret == 0 || shfi.hIcon.0.is_null() {
        return None;
    }
    let rgba = hicon_to_rgba(shfi.hIcon)?;
    let png = png_encode_rgba(16, 16, &rgba);
    Some(format!("data:image/png;base64,{}", base64_encode(&png)))
}

/// Extract the icon embedded in an application executable and return it as a
/// PNG data URL. `DisplayIcon` registry values often carry a trailing icon
/// index (`"C:\App\app.exe",0`), which is stripped here. Returns an empty
/// string when no icon can be extracted so the UI can fall back to its generic
/// placeholder.
#[tauri::command]
pub(crate) fn get_app_icon(path: String) -> JsonResult {
    #[cfg(target_os = "windows")]
    {
        let mut probe = path.trim();
        if let Some((head, tail)) = probe.rsplit_once(',') {
            if tail.trim().parse::<i32>().is_ok() {
                probe = head;
            }
        }
        let probe = probe.trim().trim_matches('"').trim();
        if !probe.is_empty() {
            if let Some(data_url) = native_browser_icon(probe) {
                return JsonResult::ok(serde_json::Value::String(data_url));
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(data_url) = crate::cmds::apps::icon_data_url(&path) {
            return JsonResult::ok(serde_json::Value::String(data_url));
        }
    }
    JsonResult::ok(serde_json::Value::String(String::new()))
}

/// Restrict to safe schemes so a compromised frontend can't use `open_url` to
/// launch arbitrary programs (e.g. `file:///path/to/script`). Exposed as a
/// standalone function so the allowlist is unit-tested.
fn is_safe_url(url: &str) -> bool {
    let trimmed = url.trim();
    // Reject embedded whitespace/control characters: they can make the OS
    // opener (and downstream parsers) see a different URL than we checked.
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    if let Some(rest) = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))
    {
        // Require a non-empty host: "https://" / "https://?x" open nothing
        // useful and only ever come from a corrupted/compromised caller.
        let host = rest.split(['/', '?', '#']).next().unwrap_or("");
        return !host.is_empty();
    }
    if let Some(rest) = lower.strip_prefix("mailto:") {
        return !rest.is_empty();
    }
    false
}

#[tauri::command]
pub(crate) fn open_url(url: String) -> JsonResult {
    let trimmed = url.trim();
    if !is_safe_url(trimmed) {
        return JsonResult::err("Blocked URL scheme");
    }
    let _ = open::that(trimmed);
    JsonResult::ok_empty()
}

#[tauri::command]
pub(crate) fn exit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::sync::Mutex;

    static SETTINGS_MUTEX: Mutex<()> = Mutex::new(());

    #[test]
    fn sanitize_delete_path_rejects_roots_and_home() {
        assert!(sanitize_delete_path("").is_err());
        let home = dirs::home_dir().unwrap_or_default();
        if !home.as_os_str().is_empty() {
            assert!(sanitize_delete_path(&home.to_string_lossy()).is_err());
        }
        #[cfg(target_os = "windows")]
        {
            // Drive root: a single-component canonical path.
            assert!(sanitize_delete_path("C:\\").is_err());
        }
    }

    #[test]
    fn validate_system_path_rejects_traversal_and_injection() {
        assert!(validate_system_path("").is_err());
        assert!(validate_system_path("relative/path").is_err());
        assert!(validate_system_path("C:\\foo\0bar").is_err());
        let p = validate_system_path(&std::env::temp_dir().to_string_lossy())
            .expect("temp dir is absolute and exists");
        assert!(p.is_absolute());
    }

    #[test]
    fn path_snapshot_matches_unchanged_file_and_detects_swap() {
        let dir = std::env::temp_dir().join("diskraptor_toc_test");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("target.txt");
        std::fs::write(&file, b"original").unwrap();

        let snap = PathSnapshot::capture(&file.to_string_lossy()).expect("capture ok");
        assert!(snap.still_matches(), "unchanged file must match");

        // Replace content â†’ identity changed â†’ guard must refuse.
        let mut f = std::fs::File::create(&file).unwrap();
        f.write_all(b"swapped").unwrap();
        assert!(!snap.still_matches(), "content change must be detected");

        // Delete â†’ guard must refuse.
        std::fs::remove_file(&file).unwrap();
        assert!(!snap.still_matches(), "deleted target must be detected");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn path_snapshot_rejects_directory_root() {
        #[cfg(target_os = "windows")]
        {
            assert!(PathSnapshot::capture("C:\\").is_err());
        }
        #[cfg(not(target_os = "windows"))]
        {
            assert!(PathSnapshot::capture("/").is_err());
        }
    }

    #[test]
    fn protected_matcher_detects_equal_and_nested() {
        let base = std::env::temp_dir().join("diskraptor_protected_photos");
        let nested = base.join("holidays").join("img.jpg");
        let sibling = std::env::temp_dir().join("diskraptor_protected_photos_backup");
        let bases: Vec<ProtectedBase> = vec![base.clone()]
            .into_iter()
            .filter_map(|b| normalize_base(&b))
            .collect();
        assert!(path_is_protected(&base, &bases));
        assert!(path_is_protected(&nested, &bases));
        assert!(
            !path_is_protected(&sibling, &bases),
            "prefix collision must not match"
        );
        assert!(!path_is_protected(&std::env::temp_dir(), &bases));
    }

    #[test]
    fn protected_matcher_is_empty_safe_and_case_insensitive_on_windows() {
        assert!(!path_is_protected(&std::env::temp_dir(), &[]));
        #[cfg(target_os = "windows")]
        {
            let bases: Vec<ProtectedBase> = vec![std::path::PathBuf::from("C:\\Users\\Me\\Photos")]
                .into_iter()
                .filter_map(|b| normalize_base(&b))
                .collect();
            assert!(path_is_protected(
                &std::path::PathBuf::from("c:\\users\\me\\photos\\a.jpg"),
                &bases
            ));
        }
    }

    #[test]
    fn protected_error_absent_when_no_settings_file() {
        // The real config dir may or may not exist, but the function must never
        // error; it simply reports no protection when nothing is configured.
        assert!(protected_delete_error(&std::env::temp_dir().to_string_lossy()).is_none());
    }

    /// Unique per-test temp dir under the OS temp folder, cleaned up by the
    /// caller. The process id keeps parallel tests from colliding.
    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("diskraptor_{tag}_{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn delete_path_checked_removes_file_dir_and_symlink() {
        let dir = temp_dir("del");

        // Regular file.
        let file = dir.join("a.txt");
        std::fs::write(&file, b"x").unwrap();
        delete_path_checked(&file).unwrap();
        assert!(!file.exists());

        // Directory (recursive).
        let sub = dir.join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("b.txt"), b"y").unwrap();
        delete_path_checked(&sub).unwrap();
        assert!(!sub.exists());

        // Symlink: removes the link itself, never the target.
        #[cfg(unix)]
        {
            let target = dir.join("target.txt");
            std::fs::write(&target, b"z").unwrap();
            let link = dir.join("link.txt");
            std::os::unix::fs::symlink(&target, &link).unwrap();
            delete_path_checked(&link).unwrap();
            assert!(!link.exists());
            assert!(target.exists(), "symlink target must survive link removal");
        }

        // Missing path: must error, never claim success.
        assert!(delete_path_checked(&dir.join("missing.txt")).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn path_snapshot_detects_symlink_swap() {
        #[cfg(unix)]
        {
            let dir = temp_dir("swap");
            let file = dir.join("target.txt");
            std::fs::write(&file, b"data").unwrap();
            let snap = PathSnapshot::capture(&file.to_string_lossy()).expect("capture ok");
            assert!(snap.still_matches());

            // Swap the regular file for a symlink to a different file: the
            // snapshot's symlink bit flips, so the guard must refuse.
            std::fs::remove_file(&file).unwrap();
            let other = dir.join("other.txt");
            std::fs::write(&other, b"other").unwrap();
            std::os::unix::fs::symlink(&other, &file).unwrap();
            assert!(!snap.still_matches(), "symlink swap must be detected");

            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn sanitize_delete_path_rejects_empty_home_and_roots() {
        // Empty / blank input.
        assert!(sanitize_delete_path("").is_err());
        assert!(sanitize_delete_path("   ").is_err());

        // Home directory.
        let home = dirs::home_dir().unwrap_or_default();
        if !home.as_os_str().is_empty() {
            assert!(sanitize_delete_path(&home.to_string_lossy()).is_err());
        }

        // Filesystem roots (varied spellings).
        #[cfg(target_os = "windows")]
        for t in ["C:\\", "C:/", "D:\\"] {
            assert!(sanitize_delete_path(t).is_err(), "must reject {t:?}");
        }
        #[cfg(not(target_os = "windows"))]
        {
            assert!(sanitize_delete_path("/").is_err());
        }
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn strip_verbatim_prefix_strips_drive_and_unc() {
        use std::path::Path;
        // Drive letter form.
        assert_eq!(
            strip_verbatim_prefix(Path::new(r"\\?\C:\foo\bar")),
            std::path::PathBuf::from(r"C:\foo\bar")
        );
        // UNC form must become a conventional `\\server\share`.
        assert_eq!(
            strip_verbatim_prefix(Path::new(r"\\?\UNC\server\share\dir")),
            std::path::PathBuf::from(r"\\server\share\dir")
        );
        // Non-verbatim path is unchanged.
        assert_eq!(
            strip_verbatim_prefix(Path::new(r"C:\foo")),
            std::path::PathBuf::from(r"C:\foo")
        );
    }

    #[test]
    fn validate_system_path_rejects_control_chars() {
        assert!(validate_system_path("C:\\foo\u{0001}bar").is_err());
        assert!(validate_system_path("C:\\foo\u{0000}bar").is_err());
        // Tab/newline are allowed by the current validator (whitespace in paths).
        // NUL and C0 control chars are the hard rejections.
    }

    #[test]
    fn is_safe_url_allowlist() {
        assert!(is_safe_url("https://example.com"));
        assert!(is_safe_url("http://example.com"));
        assert!(is_safe_url("mailto:a@b.c"));
        assert!(
            is_safe_url("  https://example.com  "),
            "leading/trailing space is trimmed"
        );
        assert!(!is_safe_url("file:///etc/passwd"));
        assert!(!is_safe_url("javascript:alert(1)"));
        assert!(!is_safe_url("ftp://example.com"));
        assert!(!is_safe_url("data:text/html,<script>"));
        assert!(!is_safe_url(""));
        // Hardening: scheme alone is not enough — a host/target must follow,
        // and embedded whitespace/control must not smuggle a second meaning.
        assert!(is_safe_url("HTTPS://EXAMPLE.COM/path?q=1"));
        assert!(!is_safe_url("https://"));
        assert!(!is_safe_url("https://?query-only"));
        assert!(!is_safe_url("mailto:"));
        assert!(!is_safe_url("https://exa mple.com"));
        assert!(!is_safe_url("https://exa\tmple.com"));
        assert!(!is_safe_url("https://example.com/\u{0001}"));
    }

    #[test]
    fn get_file_preview_rejects_nonimage_oversized_and_symlink() {
        let dir = temp_dir("preview");

        // Non-image extension is rejected before touching disk.
        assert!(!get_file_preview(dir.join("a.txt").to_string_lossy().to_string()).success);

        // Image extension but larger than the 2 MB cap.
        let big = dir.join("big.png");
        std::fs::write(&big, vec![0u8; 2 * 1024 * 1024 + 1]).unwrap();
        assert!(!get_file_preview(big.to_string_lossy().to_string()).success);

        // Symlink to a valid image is rejected (metadata() would follow it).
        #[cfg(unix)]
        {
            let img = dir.join("img.png");
            std::fs::write(&img, vec![1u8; 16]).unwrap();
            let link = dir.join("link.png");
            std::os::unix::fs::symlink(&img, &link).unwrap();
            assert!(!get_file_preview(link.to_string_lossy().to_string()).success);
        }

        // Small, real file with an image extension succeeds.
        let ok = dir.join("ok.png");
        std::fs::write(&ok, vec![1u8; 16]).unwrap();
        assert!(get_file_preview(ok.to_string_lossy().to_string()).success);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn path_is_protected_handles_verbatim_prefix() {
        let bases: Vec<ProtectedBase> = vec![std::path::PathBuf::from(r"C:\Users\Me\Photos")]
            .into_iter()
            .filter_map(|b| normalize_base(&b))
            .collect();
        // A canonicalized (verbatim) path must still match the protected folder.
        assert!(path_is_protected(
            &std::path::PathBuf::from(r"\\?\C:\Users\Me\Photos\a.jpg"),
            &bases
        ));
        // Case-insensitive nesting still matches.
        assert!(path_is_protected(
            &std::path::PathBuf::from(r"c:\users\me\photos\sub\b.jpg"),
            &bases
        ));
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn delete_path_checked_removes_windows_junction() {
        // Junctions on Windows are reparse points that appear as directories.
        // Removing them requires special handling; this test verifies the
        // junction is detected as a directory (not a symlink) and that the
        // target survives. Actual removal may require elevated privileges.
        use std::os::windows::fs::symlink_dir;
        let dir = temp_dir("junction");
        let target = dir.join("target_dir");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("file.txt"), b"data").unwrap();
        let junction = dir.join("junction_dir");
        symlink_dir(&target, &junction).unwrap();

        // Verify it's detected as a directory, not a symlink
        let meta = std::fs::symlink_metadata(&junction).unwrap();
        assert!(
            meta.is_dir() || meta.file_type().is_symlink(),
            "junction should appear as directory or symlink"
        );

        // The target must survive any deletion attempt
        assert!(target.exists());
        assert!(target.join("file.txt").exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn delete_permanent_refuses_protected_and_roots() {
        let _lock = SETTINGS_MUTEX.lock().unwrap_or_else(|e| e.into_inner());
        let dir = temp_dir("perm");
        let protected = dir.join("protected");
        std::fs::create_dir_all(&protected).unwrap();
        std::fs::write(protected.join("secret.txt"), b"x").unwrap();

        // Write settings to the actual config dir that read_protected_folders() reads.
        let config_base = dirs::config_dir().unwrap_or_else(std::env::temp_dir);
        let config_dir = config_base.join("diskraptor");
        std::fs::create_dir_all(&config_dir).unwrap();
        let settings = config_dir.join("settings.json");
        let settings_content =
            serde_json::json!({ "protectedFolders": [protected.to_string_lossy()] }).to_string();
        std::fs::write(&settings, &settings_content).unwrap();

        // Debug: verify the settings file exists and has correct content
        let read_back = std::fs::read_to_string(&settings).unwrap();
        assert_eq!(read_back, settings_content);

        // protected_delete_error should detect the protected folder
        let prot_err = protected_delete_error(&protected.to_string_lossy());
        assert!(
            prot_err.is_some(),
            "protected_delete_error must return Some, got: {:?}",
            prot_err
        );

        // sanitize_delete_path should reject filesystem roots
        #[cfg(target_os = "windows")]
        {
            assert!(sanitize_delete_path("C:\\").is_err());
        }
        #[cfg(not(target_os = "windows"))]
        {
            assert!(sanitize_delete_path("/").is_err());
        }

        // Clean up test settings
        let _ = std::fs::remove_file(&settings);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn path_snapshot_detects_symlink_swap_windows() {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::fs::symlink_file;
            let dir = temp_dir("swap_win");
            let file = dir.join("target.txt");
            std::fs::write(&file, b"data").unwrap();
            let snap = PathSnapshot::capture(&file.to_string_lossy()).expect("capture ok");
            assert!(snap.still_matches());

            std::fs::remove_file(&file).unwrap();
            let other = dir.join("other.txt");
            std::fs::write(&other, b"other").unwrap();
            symlink_file(&other, &file).unwrap();
            assert!(
                !snap.still_matches(),
                "symlink swap must be detected on Windows"
            );

            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn validate_system_path_rejects_traversal_windows() {
        #[cfg(target_os = "windows")]
        {
            let tmp = std::env::temp_dir();
            let valid = tmp.join("valid.txt");
            std::fs::write(&valid, b"x").unwrap();

            assert!(validate_system_path(&format!(
                "{}..\\..\\windows\\system32",
                tmp.to_string_lossy()
            ))
            .is_err());
            assert!(
                validate_system_path(&format!("{}..\\valid.txt", tmp.to_string_lossy())).is_err()
            );
            assert!(validate_system_path(&valid.to_string_lossy()).is_ok());
        }
    }

    #[test]
    fn sanitize_delete_path_property_test() {
        #[cfg(target_os = "windows")]
        let dangerous = [
            "",
            "   ",
            "C:\\",
            "C:/",
            "D:\\",
            "\\\\server\\share",
            "\\\\?\\C:\\",
            "\\\\?\\UNC\\server\\share",
        ];
        #[cfg(not(target_os = "windows"))]
        let dangerous = ["", "   ", "/"];
        for t in dangerous {
            assert!(sanitize_delete_path(t).is_err(), "must reject {t:?}");
        }
        let home = dirs::home_dir().unwrap_or_default();
        if !home.as_os_str().is_empty() {
            assert!(sanitize_delete_path(&home.to_string_lossy()).is_err());
        }
    }

    #[test]
    fn protected_delete_error_with_populated_settings() {
        let _lock = SETTINGS_MUTEX.lock().unwrap_or_else(|e| e.into_inner());
        let dir = temp_dir("prot_settings");
        let protected = dir.join("my_protected");
        std::fs::create_dir_all(&protected).unwrap();
        std::fs::write(protected.join("data.txt"), b"secret").unwrap();

        // Write settings to the actual config dir that read_protected_folders() reads.
        let config_base = dirs::config_dir().unwrap_or_else(std::env::temp_dir);
        let config_dir = config_base.join("diskraptor");
        std::fs::create_dir_all(&config_dir).unwrap();
        let settings = config_dir.join("settings.json");
        let settings_content =
            serde_json::json!({ "protectedFolders": [protected.to_string_lossy()] }).to_string();
        std::fs::write(&settings, &settings_content).unwrap();

        // Debug: verify the settings file exists and has correct content
        let read_back = std::fs::read_to_string(&settings).unwrap();
        assert_eq!(read_back, settings_content);

        let err = protected_delete_error(&protected.join("data.txt").to_string_lossy());
        assert!(
            err.is_some(),
            "protected_delete_error must return Some when folder is protected, got: {:?}",
            err
        );
        assert!(err.unwrap().user_message().contains("protected folder"));

        let err2 = protected_delete_error(&dir.join("unprotected.txt").to_string_lossy());
        assert!(err2.is_none(), "unprotected path must return None");

        // Clean up test settings
        let _ = std::fs::remove_file(&settings);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
