//! Native App Manager backend for macOS and Linux.
//!
//! Windows keeps its registry/winget implementation in `system.rs`; this module
//! provides the equivalent inventory, icon extraction, update check and
//! uninstall paths for the other two desktop platforms.
//!
//! Most helpers are deliberately platform-agnostic (pure parsers, PATH lookup,
//! command capture) so they are compiled and unit-tested on every build host —
//! the macOS/Linux branches cannot rot silently on a Windows CI machine.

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

use crate::cmds::system::{dir_size, in_mac_sandbox};

mod applying;
mod desktop;
mod helpers;
mod linux;
mod macos;
mod uninstall;
mod updates;

#[allow(unused_imports)]
use applying::*;

#[allow(unused_imports)]
use desktop::*;

#[allow(unused_imports)]
use helpers::*;

#[allow(unused_imports)]
use linux::*;

#[allow(unused_imports)]
pub(crate) use macos::*;

#[allow(unused_imports)]
use uninstall::*;

#[allow(unused_imports)]
use updates::*;

// ── Platform dispatch ───────────────────────────────────────────────────────

pub(crate) fn platform_list_apps() -> Result<Vec<Value>, String> {
    #[cfg(target_os = "macos")]
    {
        list_macos_apps()
    }
    #[cfg(target_os = "linux")]
    {
        list_linux_apps()
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        Err("Unsupported platform".to_string())
    }
}

pub(crate) fn platform_check_updates() -> Value {
    #[cfg(target_os = "macos")]
    {
        check_macos_updates()
    }
    #[cfg(target_os = "linux")]
    {
        check_linux_updates()
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        json!({ "supported": false, "error": "Unsupported platform", "updates": [] })
    }
}

pub(crate) fn platform_run_update(id: &str, source: &str) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        run_macos_update(id, source)
    }
    #[cfg(target_os = "linux")]
    {
        run_linux_update(id, source)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (id, source);
        Err("Unsupported platform".to_string())
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn platform_uninstall(
    name: &str,
    install_location: &str,
    package_id: &str,
    package_source: &str,
    uninstall_string: &str,
    quiet_uninstall: &str,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        uninstall_macos(
            name,
            install_location,
            package_id,
            package_source,
            uninstall_string,
            quiet_uninstall,
        )
    }
    #[cfg(target_os = "linux")]
    {
        uninstall_linux(
            name,
            install_location,
            package_id,
            package_source,
            uninstall_string,
            quiet_uninstall,
        )
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (
            name,
            install_location,
            package_id,
            package_source,
            uninstall_string,
            quiet_uninstall,
        );
        Err("Unsupported platform".to_string())
    }
}

// ── Tests ───────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_entry_reads_only_main_group() {
        let entry = parse_desktop_entry(
            "[Desktop Entry]\n\
             Name=Firefox\n\
             Exec=/usr/lib/firefox/firefox %u\n\
             Icon=firefox\n\
             Type=Application\n\
             NoDisplay=false\n\
             \n\
             [Desktop Action new-window]\n\
             Name=New Window\n\
             Exec=/usr/lib/firefox/firefox --new-window\n",
        );
        assert_eq!(entry.name, "Firefox");
        assert_eq!(entry.icon, "firefox");
        assert_eq!(entry.app_type, "Application");
        assert!(!entry.no_display);
        assert_eq!(
            exec_program(&entry.exec).as_deref(),
            Some("/usr/lib/firefox/firefox")
        );
    }

    #[test]
    fn desktop_entry_flags_hidden_apps() {
        let entry =
            parse_desktop_entry("[Desktop Entry]\nName=Helper\nHidden=true\nNoDisplay=true\n");
        assert!(entry.hidden);
        assert!(entry.no_display);
    }

    #[test]
    fn exec_program_skips_env_and_assignments() {
        let program = exec_program(
            "env BAMF_DESKTOP_FILE_HINT=/var/lib/snapd/desktop/applications/firefox_firefox.desktop /snap/bin/firefox %U",
        );
        assert_eq!(program.as_deref(), Some("/snap/bin/firefox"));

        let quoted = exec_program("\"/opt/My App/bin/app\" --flag %F");
        assert_eq!(quoted.as_deref(), Some("/opt/My App/bin/app"));

        let assignment = exec_program("FOO=bar /usr/bin/thing");
        assert_eq!(assignment.as_deref(), Some("/usr/bin/thing"));
    }

    #[test]
    fn flatpak_and_snap_ids_are_extracted() {
        assert_eq!(
            flatpak_app_id(
                "/usr/bin/flatpak run --branch=stable --arch=x86_64 org.gnome.Builder %U"
            )
            .as_deref(),
            Some("org.gnome.Builder")
        );
        assert_eq!(
            snap_package("/snap/bin/firefox %U", "firefox_firefox"),
            "firefox"
        );
        assert_eq!(
            snap_package("snap run code --unity-launch", "code_code"),
            "code"
        );
        assert_eq!(
            snap_package("/usr/bin/foo", "org.example.App_App"),
            "org.example.App"
        );
    }

    #[test]
    fn apt_upgradable_parser() {
        let text = "Listing...\n\
                    Paketlisten werden gelesen…\n\
                    firefox/jammy-updates 1:1snap1-0ubuntu2 amd64 [upgradable from: 1:1snap1-0ubuntu1]\n\
                    libfoo/jammy 2.0-1 amd64 [upgradable from: 1.0-1]\n";
        let updates = parse_apt_upgradable(text);
        assert_eq!(updates.len(), 2);
        assert_eq!(updates[0].name, "firefox");
        assert_eq!(updates[0].available, "1:1snap1-0ubuntu2");
        assert_eq!(updates[0].version, "1:1snap1-0ubuntu1");
        assert_eq!(updates[0].source, "apt");
    }

    #[test]
    fn dnf_check_update_parser() {
        let text = "Last metadata expiration check: 0:10:00 ago.\n\
                    kernel.x86_64                 6.9.4-200.fc40          updates\n\
                    firefox.x86_64                125.0.3-1.fc40          updates\n\
                    Obsoleting Packages\n";
        let updates = parse_dnf_check_update(text);
        assert_eq!(updates.len(), 2);
        assert_eq!(updates[0].name, "kernel");
        assert_eq!(updates[0].available, "6.9.4-200.fc40");
        assert_eq!(updates[1].id, "firefox");
    }

    #[test]
    fn pacman_qu_parser() {
        let updates =
            parse_pacman_qu("linux 6.9.1.arch1-1 -> 6.9.2.arch1-1\nfirefox 125.0-1 -> 126.0-1\n");
        assert_eq!(updates.len(), 2);
        assert_eq!(updates[0].version, "6.9.1.arch1-1");
        assert_eq!(updates[0].available, "6.9.2.arch1-1");
        assert_eq!(updates[1].source, "pacman");
    }

    #[test]
    fn zypper_updates_parser() {
        let text = "S  | Repository | Name | Current Version | Available Version | Arch\n\
                    ---+------------+------+-----------------+-------------------+-----\n\
                    v  | repo-oss   | zypper | 1.14.68-1       | 1.14.70-1         | x86_64\n";
        let updates = parse_zypper_updates(text);
        assert_eq!(updates.len(), 1);
        assert_eq!(updates[0].name, "zypper");
        assert_eq!(updates[0].version, "1.14.68-1");
        assert_eq!(updates[0].available, "1.14.70-1");
    }

    #[test]
    fn flatpak_and_snap_update_parsers() {
        let flatpak = parse_flatpak_updates("org.gnome.Builder\t46.1\norg.gnome.Platform\t46\n");
        assert_eq!(flatpak.len(), 2);
        assert_eq!(flatpak[0].id, "org.gnome.Builder");
        assert_eq!(flatpak[0].available, "46.1");

        let snap = parse_snap_refresh(
            "Name     Version   Rev    Size   Publisher   Notes\n\
             firefox  126.0-1   4173   250MB  mozilla✓    -\n\
             All snaps up to date.\n",
        );
        assert_eq!(snap.len(), 1);
        assert_eq!(snap[0].id, "firefox");
    }

    #[test]
    fn version_comparison_handles_numeric_parts() {
        assert!(version_is_newer("1.10.0", "1.9.9"));
        assert!(version_is_newer("2.0", "1.99.99"));
        assert!(version_is_newer("1.2.3", "1.2"));
        assert!(!version_is_newer("1.2.3", "1.2.3"));
        assert!(!version_is_newer("1.2.3", "1.2.4"));
        assert!(!version_is_newer("", "1.2.3"));
    }

    #[test]
    fn sparkle_appcast_picks_the_newest_signed_release() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
            <rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
              <channel>
                <title>Updates</title>
                <item>
                  <title>Old</title>
                  <sparkle:shortVersionString>1.0.0</sparkle:shortVersionString>
                  <enclosure url="https://example.com/old.zip" sparkle:edSignature="old"/>
                </item>
                <item>
                  <title>New</title>
                  <sparkle:shortVersionString>1.4.2</sparkle:shortVersionString>
                  <sparkle:version>142</sparkle:version>
                  <enclosure url="https://example.com/new.zip" sparkle:edSignature="new"/>
                </item>
              </channel>
            </rss>"#;
        let release = parse_sparkle_appcast(xml).expect("release");
        assert_eq!(release.version, "1.4.2");
        assert_eq!(release.enclosure_url, "https://example.com/new.zip");
        assert_eq!(release.ed_signature.as_deref(), Some("new"));
    }

    #[test]
    fn sparkle_appcast_skips_prerelease_channels() {
        let xml = r#"<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
              <channel>
                <item>
                  <sparkle:shortVersionString>1.5.0</sparkle:shortVersionString>
                  <enclosure url="https://example.com/stable.zip" sparkle:edSignature="stable"/>
                </item>
                <item>
                  <sparkle:shortVersionString>2.0.0-beta.1</sparkle:shortVersionString>
                  <sparkle:channel>beta</sparkle:channel>
                  <enclosure url="https://example.com/beta.zip" sparkle:edSignature="beta"/>
                </item>
              </channel>
            </rss>"#;
        let release = parse_sparkle_appcast(xml).expect("stable release");
        assert_eq!(release.version, "1.5.0");
        assert_eq!(release.enclosure_url, "https://example.com/stable.zip");
    }

    #[test]
    fn sparkle_appcast_uses_build_version_when_short_version_is_missing() {
        let xml = r#"<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
              <channel><item>
                <sparkle:version>142</sparkle:version>
                <enclosure url="https://example.com/app.zip" sparkle:edSignature="sig"/>
              </item></channel>
            </rss>"#;
        let release = parse_sparkle_appcast(xml).expect("release");
        assert_eq!(release.version, "142");
        assert!(release.version_is_build);
    }

    #[test]
    fn sparkle_release_considers_build_number_changes() {
        let short_release = SparkleRelease {
            version: "1.4.2".to_string(),
            version_is_build: false,
            build_version: Some("143".to_string()),
            enclosure_url: "https://example.com/app.zip".to_string(),
            ed_signature: Some("sig".to_string()),
        };
        assert!(sparkle_release_is_newer(&short_release, "1.4.2", "142"));
        assert!(!sparkle_release_is_newer(&short_release, "1.4.2", "143"));

        let build_release = SparkleRelease {
            version: "143".to_string(),
            version_is_build: true,
            build_version: Some("143".to_string()),
            enclosure_url: "https://example.com/app.zip".to_string(),
            ed_signature: Some("sig".to_string()),
        };
        assert!(sparkle_release_is_newer(&build_release, "1.4.2", "142"));
        assert!(!sparkle_release_is_newer(&build_release, "1.4.2", "143"));
    }

    #[test]
    fn mac_bundle_build_version_can_make_an_update_newer() {
        let installed = MacBundleInfo {
            version: "1.4.2".to_string(),
            build_version: "142".to_string(),
            ..MacBundleInfo::default()
        };
        let updated = MacBundleInfo {
            version: "1.4.2".to_string(),
            build_version: "143".to_string(),
            ..MacBundleInfo::default()
        };
        assert!(mac_bundle_is_newer(&updated, &installed));
        assert!(!mac_bundle_is_newer(&installed, &updated));
    }

    #[test]
    fn sparkle_appcast_ignores_unsigned_releases() {
        let xml = r#"<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
              <channel>
                <item>
                  <sparkle:shortVersionString>1.5.0</sparkle:shortVersionString>
                  <enclosure url="https://example.com/old.zip" sparkle:edSignature="old"/>
                </item>
                <item>
                  <sparkle:shortVersionString>2.0.0</sparkle:shortVersionString>
                  <enclosure url="https://example.com/unsigned.zip"/>
                </item>
              </channel>
            </rss>"#;
        let release = parse_sparkle_appcast(xml).expect("signed release");
        assert_eq!(release.version, "1.5.0");
        assert_eq!(release.enclosure_url, "https://example.com/old.zip");
    }

    #[test]
    fn sparkle_appcast_ignores_entries_without_an_enclosure() {
        let xml = r#"<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
              <channel><item>
                <sparkle:shortVersionString>9.0</sparkle:shortVersionString>
              </item></channel>
            </rss>"#;
        assert!(parse_sparkle_appcast(xml).is_none());
    }

    #[test]
    fn package_ids_are_safe_to_pass_as_arguments() {
        assert!(valid_package_id("firefox"));
        assert!(valid_package_id("org.gnome.Builder"));
        assert!(valid_package_id("code-insiders@1.2"));
        assert!(!valid_package_id(""));
        assert!(!valid_package_id("--help"));
        assert!(!valid_package_id("foo bar"));
        assert!(!valid_package_id("foo\nbar"));
    }

    #[test]
    fn size_parsing_handles_package_manager_formats() {
        assert_eq!(parse_size("12.34 MiB"), 12_939_427);
        assert_eq!(parse_size("1024"), 1024);
        assert_eq!(parse_size("1.5 GB"), 1_610_612_736);
        assert_eq!(parse_size("nonsense"), 0);
    }

    fn fake_png(width: u32, height: u32) -> Vec<u8> {
        let mut png = Vec::new();
        png.extend_from_slice(b"\x89PNG\r\n\x1a\n");
        png.extend_from_slice(&13u32.to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&width.to_be_bytes());
        png.extend_from_slice(&height.to_be_bytes());
        png.extend_from_slice(&[8, 6, 0, 0, 0]);
        png.extend_from_slice(&[0, 0, 0, 0]);
        png
    }

    fn fake_icns(entries: &[(&[u8; 4], Vec<u8>)]) -> Vec<u8> {
        let mut body = Vec::new();
        for (kind, payload) in entries {
            body.extend_from_slice(*kind);
            body.extend_from_slice(&((payload.len() + 8) as u32).to_be_bytes());
            body.extend_from_slice(payload);
        }
        let mut icns = Vec::new();
        icns.extend_from_slice(b"icns");
        icns.extend_from_slice(&((body.len() + 8) as u32).to_be_bytes());
        icns.extend_from_slice(&body);
        icns
    }

    #[test]
    fn icns_picks_a_reasonable_embedded_png() {
        let small = fake_png(32, 32);
        let medium = fake_png(256, 256);
        let huge = fake_png(1024, 1024);
        let icon = fake_icns(&[
            (b"icp5", small.clone()),
            (b"TOC ", vec![0; 16]),
            (b"ic10", huge.clone()),
            (b"ic08", medium.clone()),
            (b"ic09", fake_png(512, 512)),
        ]);
        assert_eq!(icns_png(&icon), Some(medium));

        // Only tiny icons: use the largest available.
        let tiny = fake_icns(&[(b"icp4", fake_png(16, 16)), (b"icp5", small.clone())]);
        assert_eq!(icns_png(&tiny), Some(small));

        let legacy = fake_icns(&[(b"is32", vec![1, 2, 3, 4])]);
        assert_eq!(icns_png(&legacy), None);
        assert_eq!(icns_png(b"not an icns"), None);
    }

    #[test]
    fn mac_bundle_scan_finds_vendor_folders_but_not_helpers() {
        let root = std::env::temp_dir().join(format!(
            "diskraptor-mac-scan-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(root.join("Vendor/Photoshop.app/Contents/Helpers/Helper.app"))
            .unwrap();
        std::fs::create_dir_all(root.join("Utilities/Tool.app")).unwrap();
        std::fs::write(root.join("notes.txt"), b"x").unwrap();
        std::fs::write(root.join("Broken.app"), b"not a bundle").unwrap();

        let mut found = Vec::new();
        collect_mac_app_paths(&root, 3, &mut found);
        let mut names: Vec<String> = found
            .iter()
            .filter_map(|path| path.file_name().and_then(|name| name.to_str()))
            .map(str::to_string)
            .collect();
        names.sort();
        assert_eq!(names, vec!["Photoshop.app", "Tool.app"]);

        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn icon_index_prefers_larger_and_finds_aliases() {
        let root = std::env::temp_dir().join(format!(
            "diskraptor-icon-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let small = root.join("hicolor/48x48/apps");
        let large = root.join("hicolor/256x256/apps");
        let scalable = root.join("hicolor/scalable/apps");
        std::fs::create_dir_all(&small).unwrap();
        std::fs::create_dir_all(&large).unwrap();
        std::fs::create_dir_all(&scalable).unwrap();
        std::fs::write(small.join("demo.png"), b"small").unwrap();
        std::fs::write(large.join("demo.png"), b"large").unwrap();
        std::fs::write(scalable.join("snap.other.other.svg"), b"<svg/>").unwrap();

        let index = build_icon_index_from(std::slice::from_ref(&root));
        assert_eq!(index.get("demo").unwrap(), &large.join("demo.png"));
        assert!(index.contains_key("snap.other.other"));
        assert!(index.contains_key("other"));

        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn mac_bundle_validation_rejects_non_bundles() {
        assert!(validate_mac_bundle("").is_err());
        assert!(validate_mac_bundle("relative/App.app").is_err());
        assert!(validate_mac_bundle("/definitely/not/here.app").is_err());
    }
}
