//! Finds repos below a folder.

use std::collections::VecDeque;
use std::fs;
use std::path::PathBuf;

const MAX_DEPTH: usize = 6;
const MAX_FOLDERS: usize = 30_000;
const SKIP: [&str; 4] = ["node_modules", "target", "Library", "vendor"];

/// Nearest folders first. Does not look inside a repo, except the root itself.
pub fn find(root: &str) -> Result<Vec<String>, String> {
    let root = PathBuf::from(root);
    fs::read_dir(&root).map_err(|e| format!("Cannot open {}: {e}", root.display()))?;

    let mut repos = Vec::new();
    let mut queue = VecDeque::from([(root, 0)]);
    let mut visited = 0;
    while let Some((folder, depth)) = queue.pop_front() {
        // A worktree or submodule has a .git file instead of a folder.
        if folder.join(".git").exists() {
            repos.push(folder.to_string_lossy().into_owned());
            if depth > 0 {
                continue;
            }
        }
        visited += 1;
        if depth == MAX_DEPTH || visited > MAX_FOLDERS {
            continue;
        }
        let Ok(entries) = fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            // file_type does not follow links, which avoids loops.
            let is_folder = entry.file_type().is_ok_and(|t| t.is_dir());
            if is_folder && !name.starts_with('.') && !SKIP.contains(&name.as_ref()) {
                queue.push_back((entry.path(), depth + 1));
            }
        }
    }
    repos.sort();
    Ok(repos)
}
