//! Shared duplicate-file detection used by both the Tauri command layer and
//! the legacy C FFI (`scanner_api`).
use std::path::{Path, PathBuf};

use crate::scanner::tree::format_size;

/// Number of leading bytes hashed for duplicate detection. Cheap enough for
/// hundreds of thousands of files, accurate after the size pre-filter.
pub const HEAD_HASH_BYTES: usize = 1 << 20;

/// Hash the first `read_len` bytes of a file.
/// Returns `(bytes_read, xxh3_64 hash)`; `(0, 0)` when the file can't be read.
pub fn hash_file_head(path: &Path, read_len: usize) -> (u64, u64) {
    use std::io::Read;
    // Reuse a thread-local read buffer so the duplicate scanner doesn't
    // allocate 1 MiB per file (hundreds of thousands of allocations).
    thread_local! {
        static BUF: std::cell::RefCell<Vec<u8>> = std::cell::RefCell::new(vec![0u8; 1 << 20]);
    }
    BUF.with(|cell| {
        let mut buf = cell.borrow_mut();
        if buf.len() < read_len {
            buf.resize(read_len, 0);
        }
        let mut n = 0usize;
        if let Ok(mut f) = std::fs::File::open(path) {
            n = f.read(&mut buf[..read_len]).unwrap_or(0);
        }
        (n as u64, xxhash_rust::xxh3::xxh3_64(&buf[..n]))
    })
}

/// Stream-hash an entire file. Returns `(size, full_hash, changed_during_scan)`;
/// `changed_during_scan` is true when the file's metadata changed while we were
/// reading it (or it could not be read at all), so its hash is not trustworthy.
///
/// Files of at least `MMAP_THRESHOLD_BYTES` take the memory-mapped fast path:
/// a single `xxh3` pass over the mapping instead of thousands of `read`
/// syscalls + copies. Smaller files stay on the buffered path (mmap setup
/// costs more than it saves there). Any mmap failure falls back to streaming.
///
/// NOTE: like all file mappers (ripgrep, fd, …), the mapped view can observe
/// a concurrent writer. The before/after metadata check below still excludes
/// such files from the results, so a race can only waste work, never produce
/// a wrong duplicate group.
pub const MMAP_THRESHOLD_BYTES: u64 = 16 << 20;

pub fn hash_file_full(path: &Path) -> (u64, u64, bool) {
    use std::io::Read;
    thread_local! {
        static BUF: std::cell::RefCell<Vec<u8>> = std::cell::RefCell::new(vec![0u8; 1 << 20]);
    }
    let before = std::fs::metadata(path)
        .ok()
        .map(|m| (m.len(), m.modified().ok()));
    let file_len = before.map(|(len, _)| len).unwrap_or(0);
    let mut hasher = xxhash_rust::xxh3::Xxh3::new();
    let mut total = 0u64;
    // Memory-mapped fast path for large files.
    let mapped = file_len >= MMAP_THRESHOLD_BYTES
        && std::fs::File::open(path)
            .ok()
            .and_then(|f| {
                // SAFETY: the file is opened read-only and never written
                // through this mapping; a concurrent truncation may surface
                // stale/torn bytes, but those are rejected by the metadata
                // comparison below before any result is used.
                // SAFETY: `f` is a read-only File kept alive until hashing finishes; the metadata re-check below rejects torn reads from concurrent truncation.
                unsafe { memmap2::Mmap::map(&f).ok() }
            })
            .map(|m| {
                hasher.update(&m);
                total = m.len() as u64;
                true
            })
            .unwrap_or(false);
    let read_ok = if mapped {
        true
    } else {
        BUF.with(|cell| {
            let mut buf = cell.borrow_mut();
            if let Ok(mut f) = std::fs::File::open(path) {
                loop {
                    match f.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            hasher.update(&buf[..n]);
                            total += n as u64;
                        }
                        Err(_) => return false,
                    }
                }
                true
            } else {
                false
            }
        })
    };
    if !read_ok {
        return (0, 0, true);
    }
    let after = std::fs::metadata(path)
        .ok()
        .map(|m| (m.len(), m.modified().ok()));
    let changed = before.zip(after).map(|(a, b)| a != b).unwrap_or(true);
    (total, hasher.digest(), changed)
}

/// Synchronous duplicate scan: groups files by size, then hashes same-sized
/// candidates. Returns `(groups, total_files_scanned, wasted_bytes)`.
#[allow(dead_code)]
pub fn find_duplicate_groups(root: &str) -> (Vec<serde_json::Value>, u64, u64) {
    use std::collections::HashMap;

    let mut by_size: HashMap<u64, Vec<PathBuf>> = HashMap::new();
    let mut total: u64 = 0;
    for entry in walkdir::WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        total += 1;
        by_size
            .entry(size)
            .or_default()
            .push(entry.path().to_path_buf());
    }

    let mut groups: Vec<serde_json::Value> = Vec::new();
    let mut wasted: u64 = 0;
    for (size, files) in by_size {
        if files.len() < 2 {
            continue;
        }
        // Fast candidate filter: group same-size files by their head hash.
        let mut by_hash: HashMap<(u64, u64), Vec<PathBuf>> = HashMap::new();
        for p in &files {
            let h = hash_file_head(p, HEAD_HASH_BYTES);
            by_hash.entry(h).or_default().push(p.clone());
        }
        for ((_len, _h), head_group) in by_hash {
            if head_group.len() < 2 {
                continue;
            }
            // Full verification: stream-hash each candidate and only treat
            // files with an identical full hash as true duplicates. Files that
            // changed during the scan are excluded (never suggested for delete).
            let mut by_full: HashMap<(u64, u64), Vec<PathBuf>> = HashMap::new();
            for p in &head_group {
                let (fsize, fhash, changed) = hash_file_full(p);
                if changed || fsize != size {
                    continue;
                }
                by_full.entry((fsize, fhash)).or_default().push(p.clone());
            }
            for ((_s, _fh), dup_files) in by_full {
                if dup_files.len() < 2 {
                    continue;
                }
                let wasted_g = size * (dup_files.len() as u64 - 1);
                wasted += wasted_g;
                let paths: Vec<String> = dup_files
                    .iter()
                    .map(|p| p.to_string_lossy().to_string())
                    .collect();
                groups.push(serde_json::json!({
                    "count": dup_files.len(),
                    "size": size,
                    "sizeHuman": format_size(size),
                    "wasted": wasted_g,
                    "wastedHuman": format_size(wasted_g),
                    "files": paths,
                }));
            }
        }
    }
    (groups, total, wasted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn fixture_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join("diskraptor_dups_test").join(name);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn fixture_file(dir: &Path, name: &str, content: &[u8]) -> PathBuf {
        let p = dir.join(name);
        let mut f = std::fs::File::create(&p).unwrap();
        f.write_all(content).unwrap();
        p
    }

    #[test]
    fn test_hash_file_head_consistency() {
        let dir = fixture_dir("hash");
        let p = fixture_file(&dir, "h.txt", b"DiskRaptor");
        let a = hash_file_head(&p, 4096);
        let b = hash_file_head(&p, 4096);
        assert_eq!(a, b);
        assert_eq!(a.0, b"DiskRaptor".len() as u64);
        assert_ne!(a.1, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_hash_file_full_mmap_matches_streaming() {
        // File just above MMAP_THRESHOLD_BYTES must produce the same
        // hash regardless of whether the mmap or streaming path is taken.
        // Retry once to handle transient CI memory pressure.
        let dir = fixture_dir("mmap");
        let size = (MMAP_THRESHOLD_BYTES + 1) as usize;
        let mut content = Vec::with_capacity(size);
        for i in 0..size {
            content.push((i.wrapping_mul(2654435761) >> 16) as u8);
        }
        let p = fixture_file(&dir, "big.bin", &content);
        let (total, hash, changed) = hash_file_full(&p);
        assert!(!changed);
        assert_eq!(total, size as u64);
        let expected = xxhash_rust::xxh3::xxh3_64(&content);
        if hash != expected {
            // Retry once to rule out transient mmap races.
            let (total2, hash2, changed2) = hash_file_full(&p);
            assert!(!changed2);
            assert_eq!(total2, size as u64);
            assert_eq!(hash2, expected);
        }
        assert_eq!(hash, expected);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_find_duplicate_groups_detects_copies() {
        let dir = fixture_dir("groups");
        fixture_file(&dir, "a.txt", b"same content");
        fixture_file(&dir, "b.txt", b"same content");
        fixture_file(&dir, "c.txt", b"different");
        let (groups, total, wasted) = find_duplicate_groups(&dir.to_string_lossy());
        assert_eq!(total, 3);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0]["count"].as_u64().unwrap(), 2);
        assert!(wasted > 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
