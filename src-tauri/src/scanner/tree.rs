use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fmt;

/// Compact node type — stored as a single byte.
/// Serialized as integer (0=directory, 1=file) for the JS frontend.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum NodeType {
    Directory = 0,
    File = 1,
}

impl serde::Serialize for NodeType {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_u8(*self as u8)
    }
}

impl<'de> serde::Deserialize<'de> for NodeType {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        match u8::deserialize(deserializer)? {
            0 => Ok(NodeType::Directory),
            1 => Ok(NodeType::File),
            v => Err(serde::de::Error::custom(format!(
                "invalid node type: {}",
                v
            ))),
        }
    }
}

impl fmt::Display for NodeType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            NodeType::Directory => write!(f, "directory"),
            NodeType::File => write!(f, "file"),
        }
    }
}

/// A single node in the arena‑allocated tree.
/// All child/sibling references are indices into the arena (`Vec<Node>`).
/// This avoids per‑node `Box`/`Rc` overhead and keeps memory contiguous
/// for cache‑friendly traversal.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeNode {
    /// File or directory name (not the full path)
    pub name: String,
    /// Total size in bytes (aggregated for directories)
    pub size: u64,
    /// Number of files in this subtree (1 for files)
    pub file_count: u64,
    /// Number of directories in this subtree (1 for directories)
    pub dir_count: u64,
    /// Node type discriminator
    pub node_type: NodeType,
    /// Parent index in the arena. `u32::MAX` = root.
    pub parent: u32,
    /// Index of the first child. `u32::MAX` = none.
    pub first_child: u32,
    /// Index of the next sibling. `u32::MAX` = none.
    pub next_sibling: u32,
    /// Depth in the tree (0 = root)
    pub depth: u16,
    /// Chunk identifier – which serialisation chunk this node belongs to
    pub chunk_id: u32,
    /// Last modification time (Unix epoch seconds). 0 = unknown/not set.
    pub mtime: u64,
}

impl TreeNode {
    #[allow(dead_code)]
    pub fn is_directory(&self) -> bool {
        self.node_type == NodeType::Directory
    }

    pub fn is_file(&self) -> bool {
        self.node_type == NodeType::File
    }

    /// Human‑readable size string
    #[allow(dead_code)]
    pub fn size_human(&self) -> String {
        format_size(self.size)
    }
}

/// Arena‑allocated tree that can hold millions of nodes.
/// Memory: ~56 bytes per node + string storage.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeNodeArena {
    pub nodes: Vec<TreeNode>,
    /// Cached absolute paths per arena index (avoids repeated parent-chain walks).
    #[serde(skip)]
    pub path_cache: HashMap<u32, String>,
}

impl TreeNodeArena {
    pub fn new() -> Self {
        Self {
            nodes: Vec::new(),
            path_cache: HashMap::new(),
        }
    }

    /// Resolve and cache the absolute path for a node index.
    pub fn node_path(&mut self, root_path: &str, idx: u32) -> String {
        if let Some(cached) = self.path_cache.get(&idx) {
            return cached.clone();
        }
        let path = crate::cmds::scan::arena_node_path(self, root_path, idx as usize);
        self.path_cache.insert(idx, path.clone());
        path
    }

    #[allow(dead_code)]
    pub fn with_capacity(cap: usize) -> Self {
        Self {
            nodes: Vec::with_capacity(cap),
            path_cache: HashMap::new(),
        }
    }

    /// Estimate a reasonable initial capacity based on filesystem size.
    /// Uses a default of 1M if the path can't be probed.
    pub fn with_estimated_capacity(root_path: &str) -> Self {
        let cap = estimate_node_capacity(root_path);
        Self {
            nodes: Vec::with_capacity(cap),
            path_cache: HashMap::new(),
        }
    }

    /// Allocate a new node and return its index.
    pub fn alloc(&mut self, node: TreeNode) -> u32 {
        let idx = self.nodes.len() as u32;
        self.nodes.push(node);
        idx
    }

    #[allow(dead_code)]
    /// Borrow a node by index.
    pub fn get(&self, idx: u32) -> &TreeNode {
        &self.nodes[idx as usize]
    }

    #[allow(dead_code)]
    pub fn get_mut(&mut self, idx: u32) -> &mut TreeNode {
        &mut self.nodes[idx as usize]
    }

    #[allow(dead_code)]
    /// Total capacity in bytes (approximate)
    pub fn approx_heap_bytes(&self) -> usize {
        self.nodes.capacity() * std::mem::size_of::<TreeNode>()
            + self.nodes.iter().map(|n| n.name.capacity()).sum::<usize>()
    }

    pub fn len(&self) -> usize {
        self.nodes.len()
    }

    #[allow(dead_code)]
    pub fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }
}

// ── Helpers ────────────────────────────────────────────────────────────────

/// Cached available-memory value (bytes). `sysinfo::System::new()` reads system
/// files (e.g. /proc/meminfo) and is invoked several times per scan (arena
/// estimate + node cap in every walker). Cache the result for a short TTL so
/// a single scan never re-reads the system a dozen times.
pub fn available_memory_bytes() -> u64 {
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};
    static CACHE: OnceLock<std::sync::Mutex<(Instant, u64)>> = OnceLock::new();
    let cache =
        CACHE.get_or_init(|| std::sync::Mutex::new((Instant::now() - Duration::from_secs(11), 0)));
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    if guard.0.elapsed() >= Duration::from_secs(10) {
        let mut sys = sysinfo::System::new().unwrap();
        sys.refresh_memory();
        guard.1 = sys.available_memory().max(256 * 1024 * 1024);
        guard.0 = Instant::now();
    }
    guard.1
}

/// Check if the system is under memory pressure.
/// Returns true if available memory is below the threshold (default 512 MB).
pub fn check_memory_pressure(threshold_mb: u64) -> anyhow::Result<()> {
    let avail = available_memory_bytes();
    let threshold = threshold_mb * 1024 * 1024;
    if avail < threshold {
        anyhow::bail!(
            "Memory pressure: only {} MB available, need at least {} MB",
            avail / 1024 / 1024,
            threshold_mb
        )
    } else {
        Ok(())
    }
}

/// Try to estimate the initial number of nodes to reserve.
///
/// The old heuristic reserved up to 20M nodes (~1.6 GB) purely from how much
/// RAM happened to be free, no matter how small the scanned target was — every
/// tiny scan paid a huge up-front allocation. `Vec` grows geometrically, so the
/// initial reservation only needs to cover the common case; huge scans grow
/// from there. Cap the reserve at 1M nodes (~80 MB).
fn estimate_node_capacity(_root_path: &str) -> usize {
    let avail = available_memory_bytes();
    let by_ram = (avail / (128 * 4)) as usize;
    by_ram.clamp(50_000, 1_000_000)
}

/// Format bytes to a human-readable string.
/// Result cached per unique size — many nodes share the same size.
static FORMAT_SIZE_CACHE: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<u64, String>>,
> = std::sync::OnceLock::new();

#[inline]
pub fn format_size(bytes: u64) -> String {
    // Check cache first — avoids repeated division/string formatting for
    // identical sizes (very common with small files).
    let cache =
        FORMAT_SIZE_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Ok(cache) = cache.lock() {
        if let Some(s) = cache.get(&bytes) {
            return s.clone();
        }
    }
    const UNITS: &[&str] = &["B", "KB", "MB", "GB", "TB", "PB", "EB"];
    if bytes == 0 {
        return "0 B".into();
    }
    // Integer unit index: repeated division by 1024 (no f64 log2/pow).
    let mut unit_idx = 0usize;
    let mut value = bytes as f64;
    while value >= 1024.0 && unit_idx < UNITS.len() - 1 {
        value /= 1024.0;
        unit_idx += 1;
    }
    // Promote values that would round up to the next unit.
    if unit_idx > 0 && unit_idx < UNITS.len() - 1 && value >= 1023.995 {
        unit_idx += 1;
        value /= 1024.0;
    }
    let s = if unit_idx == 0 {
        format!("{} {}", bytes, UNITS[unit_idx])
    } else {
        format!("{:.2} {}", value, UNITS[unit_idx])
    };
    // Store in cache (bounded implicitly by unique sizes in a scan).
    if let Ok(mut cache) = FORMAT_SIZE_CACHE.get().unwrap().lock() {
        cache.insert(bytes, s.clone());
    }
    s
}

// ── Serialisation wrappers ──────────────────────────────────────────────────

/// A chunk of tree data sent to the UI.
/// The UI can insert these nodes into its own virtual tree.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeChunk {
    pub chunk_id: u32,
    pub total_chunks: u32,
    pub total_nodes: u32,
    /// Arena index of the first node in this chunk (lets the UI place nodes
    /// without assuming a fixed chunk size).
    pub start_index: u32,
    pub nodes: Vec<TreeNode>,
}

/// Clone-free chunk view. Serializes the same JSON shape as `TreeChunk`
/// (including the per-node `chunk_id` patch) but borrows from the arena, so a
/// 10k-node chunk no longer needs a full `Vec<TreeNode>` clone on every
/// `get_chunk` call.
pub struct BorrowedChunk<'a> {
    pub chunk_id: u32,
    pub total_chunks: u32,
    pub total_nodes: u32,
    pub start_index: u32,
    pub nodes: &'a [TreeNode],
}

impl<'a> BorrowedChunk<'a> {
    pub fn new(
        chunk_id: u32,
        total_chunks: u32,
        total_nodes: u32,
        start_index: u32,
        nodes: &'a [TreeNode],
    ) -> Self {
        Self {
            chunk_id,
            total_chunks,
            total_nodes,
            start_index,
            nodes,
        }
    }
}

struct BorrowedNodes<'a>(u32, u32, &'a [TreeNode]);

/// A borrowed view of a single `TreeNode` that serializes like a `TreeNode`
/// but with `chunk_id` patched to the provided value — no clone required.
pub struct BorrowedNode<'a>(u32, u32, &'a TreeNode);

impl<'a> BorrowedNode<'a> {
    pub fn new(chunk_id: u32, arena_index: u32, node: &'a TreeNode) -> Self {
        Self(chunk_id, arena_index, node)
    }
}

impl serde::Serialize for BorrowedChunk<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = serializer.serialize_struct("TreeChunk", 5)?;
        st.serialize_field("chunk_id", &self.chunk_id)?;
        st.serialize_field("total_chunks", &self.total_chunks)?;
        st.serialize_field("total_nodes", &self.total_nodes)?;
        st.serialize_field("start_index", &self.start_index)?;
        st.serialize_field(
            "nodes",
            &BorrowedNodes(self.chunk_id, self.start_index, self.nodes),
        )?;
        st.end()
    }
}

impl serde::Serialize for BorrowedNodes<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeSeq;
        let mut seq = serializer.serialize_seq(Some(self.2.len()))?;
        for (offset, node) in self.2.iter().enumerate() {
            seq.serialize_element(&BorrowedNode(self.0, self.1 + offset as u32, node))?;
        }
        seq.end()
    }
}

impl serde::Serialize for BorrowedNode<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = serializer.serialize_struct("TreeNode", 12)?;
        st.serialize_field("name", &self.2.name)?;
        st.serialize_field("size", &self.2.size)?;
        st.serialize_field("file_count", &self.2.file_count)?;
        st.serialize_field("dir_count", &self.2.dir_count)?;
        st.serialize_field("node_type", &self.2.node_type)?;
        st.serialize_field("parent", &self.2.parent)?;
        st.serialize_field("first_child", &self.2.first_child)?;
        st.serialize_field("next_sibling", &self.2.next_sibling)?;
        st.serialize_field("depth", &self.2.depth)?;
        st.serialize_field("chunk_id", &self.0)?;
        st.serialize_field("mtime", &self.2.mtime)?;
        // Direct child fetches are sparse, so the frontend needs the real
        // arena identity instead of allocating a dense surrogate index.
        st.serialize_field("arena_index", &self.1)?;
        st.end()
    }
}

/// Summary statistics for a scan.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanStats {
    pub total_files: u64,
    pub total_dirs: u64,
    pub total_size: u64,
    pub scan_time_ms: u64,
    pub top_files: Vec<TopFileEntry>,
    pub file_type_breakdown: Vec<FileTypeCount>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopFileEntry {
    pub path: String,
    pub size: u64,
    pub size_human: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileTypeCount {
    pub extension: String,
    pub count: u64,
    pub total_size: u64,
    pub size_human: String,
}

impl Default for TreeNodeArena {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_node(name: &str, size: u64, node_type: NodeType) -> TreeNode {
        TreeNode {
            name: name.into(),
            size,
            file_count: if node_type == NodeType::File { 1 } else { 0 },
            dir_count: if node_type == NodeType::Directory {
                1
            } else {
                0
            },
            node_type,
            parent: u32::MAX,
            first_child: u32::MAX,
            next_sibling: u32::MAX,
            depth: 0,
            chunk_id: 0,
            mtime: 0,
        }
    }

    #[test]
    fn test_arena_empty() {
        let arena = TreeNodeArena::new();
        assert!(arena.is_empty());
        assert_eq!(arena.len(), 0);
    }

    #[test]
    fn test_arena_alloc_one() {
        let mut arena = TreeNodeArena::new();
        let idx = arena.alloc(make_node("root", 0, NodeType::Directory));
        assert_eq!(idx, 0);
        assert_eq!(arena.len(), 1);
    }

    #[test]
    fn test_arena_alloc_multiple() {
        let mut arena = TreeNodeArena::with_capacity(10);
        let r = arena.alloc(make_node("root", 0, NodeType::Directory));
        let c1 = arena.alloc(make_node("a.txt", 100, NodeType::File));
        let c2 = arena.alloc(make_node("b.txt", 200, NodeType::File));
        assert_eq!(r, 0);
        assert_eq!(c1, 1);
        assert_eq!(c2, 2);
        assert_eq!(arena.len(), 3);
    }

    #[test]
    fn test_arena_get_node() {
        let mut arena = TreeNodeArena::new();
        arena.alloc(make_node("root", 0, NodeType::Directory));
        let node = arena.get(0);
        assert_eq!(node.name, "root");
        assert!(node.is_directory());
    }

    #[test]
    fn test_arena_get_mut() {
        let mut arena = TreeNodeArena::new();
        arena.alloc(make_node("root", 0, NodeType::Directory));
        arena.get_mut(0).size = 999;
        assert_eq!(arena.get(0).size, 999);
    }

    #[test]
    fn test_node_is_file() {
        let f = make_node("f", 10, NodeType::File);
        assert!(f.is_file());
        assert!(!f.is_directory());
    }

    #[test]
    fn test_node_size_human() {
        let f = make_node("f", 1024, NodeType::File);
        assert_eq!(f.size_human(), "1.00 KB");
    }

    #[test]
    fn test_format_size_zero() {
        assert_eq!(format_size(0), "0 B");
    }

    #[test]
    fn test_format_size_kb() {
        assert_eq!(format_size(2048), "2.00 KB");
    }

    #[test]
    fn test_format_size_mb() {
        assert_eq!(format_size(5 * 1024 * 1024), "5.00 MB");
    }

    #[test]
    fn test_format_size_promotes_rounding_overflow() {
        // Just under 1 MiB must not render as "1024.00 KB".
        assert_eq!(format_size(1024 * 1024 - 1), "1.00 MB");
        assert_eq!(format_size(1024 * 1024), "1.00 MB");
    }

    #[test]
    fn test_format_size_eb_and_max() {
        assert_eq!(format_size(1u64 << 60), "1.00 EB");
        assert_eq!(format_size(u64::MAX), "16.00 EB");
    }

    #[test]
    fn test_arena_with_capacity() {
        let arena = TreeNodeArena::with_capacity(50_000);
        assert!(arena.nodes.capacity() >= 50_000);
    }

    #[test]
    fn test_approx_heap_bytes() {
        let mut arena = TreeNodeArena::new();
        arena.alloc(make_node("hello.txt", 100, NodeType::File));
        assert!(arena.approx_heap_bytes() > 0);
    }
}
