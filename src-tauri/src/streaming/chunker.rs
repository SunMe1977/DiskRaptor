use crate::scanner::tree::*;
use anyhow::Result;

/// Chunk size in number of nodes.
/// Configurable via `settings.chunk_size`; defaults to 10_000.
///
/// Optimal for transfer: ~10 000 nodes per chunk.
/// With ~56 bytes/node + string content, this is roughly 1–2 MB per chunk.
/// Override at your own risk — values below 500 or above 100_000 will be clamped.
pub const DEFAULT_CHUNK_SIZE: u32 = 10_000;
pub const MIN_CHUNK_SIZE: u32 = 500;
pub const MAX_CHUNK_SIZE: u32 = 100_000;

/// Resolve the effective chunk size from settings, falling back to the default.
/// Invalid / out-of-range values are clamped to [MIN_CHUNK_SIZE, MAX_CHUNK_SIZE].
pub fn chunk_size(settings: &Option<serde_json::Value>) -> u32 {
    let raw = settings
        .as_ref()
        .and_then(|s| s.get("chunk_size"))
        .and_then(|v| v.as_u64())
        .unwrap_or(DEFAULT_CHUNK_SIZE as u64);
    // Clamp in u64 first so huge values (e.g. u64::MAX from a corrupt
    // settings file) saturate to MAX instead of truncating on `as u32`.
    raw.clamp(MIN_CHUNK_SIZE as u64, MAX_CHUNK_SIZE as u64) as u32
}

/// Splits the arena tree into ordered chunks for streaming to the UI.
///
/// Nodes are taken in **arena allocation order**. The walker always allocates a
/// directory before its children, so every parent appears earlier than its
/// children — the UI can insert nodes immediately without back‑patching. The
/// order is *not* BFS; it is the preorder in which the walker discovered nodes.
///
/// # Arguments
/// * `arena` - The completed arena tree.
/// * `settings` - Optional settings object; `settings.chunk_size` overrides the default.
///
/// # Returns
/// A vector of `TreeChunk` objects, each containing up to the configured chunk size.
#[allow(dead_code)]
pub fn chunk_tree(
    arena: &TreeNodeArena,
    settings: &Option<serde_json::Value>,
) -> Result<Vec<TreeChunk>> {
    let size = chunk_size(settings);
    let total = arena.nodes.len() as u32;
    let total_chunks = total.div_ceil(size);
    let mut chunks = Vec::with_capacity(total_chunks as usize);

    for chunk_id in 0..total_chunks {
        // Promote to u64 to avoid u32 overflow on huge arenas.
        let start = (chunk_id as u64 * size as u64) as usize;
        let end = (((chunk_id as u64 + 1) * size as u64).min(total as u64)) as usize;

        let mut nodes: Vec<TreeNode> = Vec::with_capacity(end - start);
        for idx in start..end {
            let mut node = arena.nodes[idx].clone();
            node.chunk_id = chunk_id;
            nodes.push(node);
        }

        chunks.push(TreeChunk {
            chunk_id,
            total_chunks,
            total_nodes: total,
            start_index: start as u32,
            nodes,
        });
    }

    Ok(chunks)
}

/// Root node info sent to the UI immediately (before any chunk).
#[allow(dead_code)]
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ScanRootInfo {
    pub root_index: u32,
    pub total_nodes: u32,
    pub total_chunks: u32,
}

/// Get the root info for a scan result.
#[allow(dead_code)]
pub fn get_root_info(arena: &TreeNodeArena, settings: &Option<serde_json::Value>) -> ScanRootInfo {
    let total = arena.nodes.len() as u32;
    let size = chunk_size(settings);
    ScanRootInfo {
        root_index: 0,
        total_nodes: total,
        total_chunks: total.div_ceil(size),
    }
}

/// Safe chunk generator for large trees — only creates root + first-level children.
/// Returns a single TreeChunk that fits on the stack.
#[allow(dead_code)]
pub fn make_root_chunk(arena: &TreeNodeArena) -> Vec<TreeChunk> {
    let total = arena.nodes.len() as u32;
    let mut nodes = Vec::new();
    // Root (index 0)
    if !arena.nodes.is_empty() {
        let mut root = arena.nodes[0].clone();
        root.chunk_id = 0;
        nodes.push(root);
        // First-level children (bounded: corrupt next_sibling can't OOB-panic or loop forever)
        let mut child = arena.nodes[0].first_child;
        let mut guard: usize = 0;
        const MAX_SIBLINGS: usize = 1_000_000;
        while child != u32::MAX && guard < MAX_SIBLINGS {
            guard += 1;
            let Some(node) = arena.nodes.get(child as usize) else {
                break;
            };
            let next = node.next_sibling;
            let mut cloned = node.clone();
            cloned.chunk_id = 0;
            nodes.push(cloned);
            child = next;
        }
    }
    vec![TreeChunk {
        chunk_id: 0,
        total_chunks: 1,
        total_nodes: total,
        start_index: 0,
        nodes,
    }]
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

    fn small_arena() -> TreeNodeArena {
        let mut arena = TreeNodeArena::new();
        let root = arena.alloc(make_node("/", 300, NodeType::Directory));
        let c1 = arena.alloc(make_node("a.txt", 100, NodeType::File));
        let c2 = arena.alloc(make_node("b.txt", 200, NodeType::File));
        arena.get_mut(root).first_child = c1;
        arena.get_mut(c1).parent = root;
        arena.get_mut(c1).next_sibling = c2;
        arena.get_mut(c2).parent = root;
        arena
    }

    #[test]
    fn test_chunk_tree_empty() {
        let arena = TreeNodeArena::new();
        let chunks = chunk_tree(&arena, &None).unwrap();
        assert!(chunks.is_empty());
    }

    #[test]
    fn test_chunk_tree_small() {
        let arena = small_arena();
        let chunks = chunk_tree(&arena, &None).unwrap();
        assert_eq!(chunks.len(), 1);
        let c = &chunks[0];
        assert_eq!(c.chunk_id, 0);
        assert_eq!(c.total_chunks, 1);
        assert_eq!(c.total_nodes, 3);
        assert_eq!(c.nodes.len(), 3);
        assert_eq!(c.nodes[0].name, "/");
        assert_eq!(c.nodes[1].name, "a.txt");
    }

    #[test]
    fn test_chunk_tree_chunk_id_assigned() {
        let arena = small_arena();
        let chunks = chunk_tree(&arena, &None).unwrap();
        for node in &chunks[0].nodes {
            assert_eq!(node.chunk_id, 0);
        }
    }

    /// Parents must always arrive before their children, including across chunk
    /// boundaries, and `start_index`/`chunk_id`/`total_chunks` must line up.
    #[test]
    fn test_chunk_tree_parent_before_child_multiple_chunks() {
        // Build a deep tree big enough to span several chunks: each node is its
        // parent's child, allocated in preorder (parent first).
        let mut arena = TreeNodeArena::new();
        let mut last = arena.alloc(make_node("root", 0, NodeType::Directory));
        for i in 0..(DEFAULT_CHUNK_SIZE as usize * 2 + 5) {
            let child = arena.alloc(make_node(&format!("n{}", i), 1, NodeType::File));
            arena.get_mut(last).first_child = child;
            arena.get_mut(child).parent = last;
            last = child;
        }
        let chunks = chunk_tree(&arena, &None).unwrap();
        assert!(
            chunks.len() >= 3,
            "expected >= 3 chunks, got {}",
            chunks.len()
        );

        // start_index continuity across chunks
        let mut expect_start = 0u32;
        for c in &chunks {
            assert_eq!(c.start_index, expect_start);
            assert_eq!(c.total_chunks, chunks.len() as u32);
            expect_start += c.nodes.len() as u32;
        }
        assert_eq!(expect_start, arena.len() as u32);

        // every node in the flat stream must appear after its parent
        let mut parent_index: std::collections::HashMap<u32, usize> =
            std::collections::HashMap::new();
        let mut order = 0usize;
        for c in &chunks {
            for (i, n) in c.nodes.iter().enumerate() {
                let arena_index = c.start_index + i as u32;
                if n.parent != u32::MAX {
                    let parent_pos = parent_index[&n.parent];
                    assert!(
                        parent_pos < order,
                        "parent of '{}' appears after child (index {})",
                        n.name,
                        arena_index
                    );
                }
                parent_index.insert(arena_index, order);
                order += 1;
            }
        }
    }

    #[test]
    fn test_get_root_info() {
        let arena = small_arena();
        let info = get_root_info(&arena, &None);
        assert_eq!(info.root_index, 0);
        assert_eq!(info.total_nodes, 3);
        assert_eq!(info.total_chunks, 1);
    }

    #[test]
    fn test_get_root_info_empty() {
        let arena = TreeNodeArena::new();
        let info = get_root_info(&arena, &None);
        assert_eq!(info.total_nodes, 0);
        assert_eq!(info.total_chunks, 0);
    }

    #[test]
    fn test_make_root_chunk() {
        let arena = small_arena();
        let chunks = make_root_chunk(&arena);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].nodes.len(), 3);
        assert_eq!(chunks[0].nodes[0].name, "/");
    }

    #[test]
    fn test_make_root_chunk_empty() {
        let arena = TreeNodeArena::new();
        let chunks = make_root_chunk(&arena);
        assert_eq!(chunks.len(), 1);
        assert!(chunks[0].nodes.is_empty());
    }

    #[test]
    fn test_root_info_serialize() {
        let arena = small_arena();
        let info = get_root_info(&arena, &None);
        let json = serde_json::to_string(&info).unwrap();
        assert!(json.contains("\"total_nodes\":3"));
    }

    #[test]
    fn test_chunk_size_defaults() {
        assert_eq!(chunk_size(&None), DEFAULT_CHUNK_SIZE);
    }

    #[test]
    fn test_chunk_size_from_settings() {
        let settings = serde_json::json!({ "chunk_size": 5000 });
        assert_eq!(chunk_size(&Some(settings)), 5000);
    }

    #[test]
    fn test_chunk_size_clamps_low() {
        let settings = serde_json::json!({ "chunk_size": 10 });
        assert_eq!(chunk_size(&Some(settings)), MIN_CHUNK_SIZE);
    }

    #[test]
    fn test_chunk_size_clamps_high() {
        let settings = serde_json::json!({ "chunk_size": 999_999 });
        assert_eq!(chunk_size(&Some(settings)), MAX_CHUNK_SIZE);
    }
}
