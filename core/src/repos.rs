//! Finds repos below a folder, and makes new ones.

use crate::git;
use std::collections::VecDeque;
use std::fs;
use std::path::PathBuf;

const MAX_DEPTH: usize = 6;
const MAX_FOLDERS: usize = 30_000;
const SKIP: [&str; 5] = ["node_modules", "target", "Library", "vendor", "AppData"];

/// A path as people type it, which may start with ~.
fn full_path(text: &str) -> Result<PathBuf, String> {
    let text = text.trim();
    let path = match text.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            let home = std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map_err(|_| "No home directory")?;
            PathBuf::from(home).join(rest.trim_start_matches(['/', '\\']))
        }
        _ => PathBuf::from(text),
    };
    if path.is_absolute() { Ok(path) } else { Err("Enter a full path, or one that starts with ~".into()) }
}

/// Clones into a new folder inside `folder`, named after the repo like git does.
pub fn clone(url: &str, folder: &str) -> Result<String, String> {
    let url = url.trim();
    let name = url.trim_end_matches('/').rsplit(['/', ':', '\\']).next().unwrap_or_default();
    let name = name.strip_suffix(".git").unwrap_or(name);
    if name.is_empty() || name.starts_with(['.', '-']) {
        return Err("Enter the address of a repo".into());
    }
    let folder = full_path(folder)?;
    let path = folder.join(name);
    if path.exists() {
        return Err(format!("{} already exists", path.display()));
    }
    fs::create_dir_all(&folder).map_err(|e| format!("Cannot create {}: {e}", folder.display()))?;
    git::act(&folder.to_string_lossy(), &["clone", "--", url, name])?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn create(path: &str) -> Result<String, String> {
    let path = full_path(path)?;
    if path.join(".git").exists() {
        return Err(format!("{} is a repo already", path.display()));
    }
    fs::create_dir_all(&path).map_err(|e| format!("Cannot create {}: {e}", path.display()))?;
    let path = path.to_string_lossy().into_owned();
    git::act(&path, &["init"])?;
    Ok(path)
}

/// Nearest folders first. Does not look inside a repo, except the root itself.
pub fn find(root: &str) -> Result<Vec<String>, String> {
    let root = full_path(root)?;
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
