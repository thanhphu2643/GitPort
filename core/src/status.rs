//! The state of the working tree, from `git status --porcelain=v2`.

use crate::git;
use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// None when HEAD is detached.
    branch: Option<String>,
    /// None before the first commit.
    head: Option<String>,
    upstream: Option<String>,
    /// Commits to push and to pull.
    ahead: u32,
    behind: u32,
    merging: bool,
    files: Vec<ChangedFile>,
    /// Differs when any branch, tag or stash moved.
    refs_key: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    path: String,
    old_path: Option<String>,
    /// M, A, D, R (renamed) or U (conflict).
    kind: char,
    untracked: bool,
}

pub fn load(repo: &str) -> Result<Status, String> {
    let out = git::read(repo, &["status", "--porcelain=v2", "--branch", "--untracked-files=all", "-z"])?;
    let mut status = parse(&String::from_utf8_lossy(&out));
    status.merging = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"].iter().any(|h| git::resolve(repo, h).is_some());

    let mut hasher = DefaultHasher::new();
    git::read(repo, &["for-each-ref", "--format=%(refname) %(objectname)"])?.hash(&mut hasher);
    status.refs_key = format!("{:x}", hasher.finish());
    Ok(status)
}

fn parse(text: &str) -> Status {
    let mut status = Status::default();
    let mut parts = text.split('\0');
    while let Some(entry) = parts.next() {
        let Some((tag, rest)) = entry.split_once(' ') else { continue };
        // The path is the last field and may contain spaces itself.
        let path = |fields: usize| rest.splitn(fields, ' ').last().unwrap_or_default().to_string();
        let states = rest.get(..2).unwrap_or("..");
        match tag {
            "#" => header(&mut status, rest),
            "1" => status.files.push(ChangedFile { path: path(8), old_path: None, kind: kind(states), untracked: false }),
            "2" => {
                // A copy leaves the original alone, so it is simply a new file.
                let copied = states.contains('C');
                let old = parts.next().map(String::from).filter(|_| !copied);
                let kind = if states.ends_with('D') { 'D' } else if copied { 'A' } else { 'R' };
                status.files.push(ChangedFile { path: path(9), old_path: old, kind, untracked: false });
            }
            "u" => status.files.push(ChangedFile { path: path(10), old_path: None, kind: 'U', untracked: false }),
            "?" => {
                // Removed from the index but still on disk: one changed file, not two.
                if let Some(file) = status.files.iter_mut().find(|f| f.path == rest) {
                    file.kind = 'M';
                    file.untracked = true;
                } else {
                    status.files.push(ChangedFile { path: rest.to_string(), old_path: None, kind: 'A', untracked: true });
                }
            }
            _ => {}
        }
    }
    status.files.sort_by_cached_key(|f| f.path.to_lowercase());
    status
}

fn header(status: &mut Status, text: &str) {
    let Some((name, value)) = text.split_once(' ') else { return };
    match name {
        "branch.oid" if value != "(initial)" => status.head = Some(value.to_string()),
        "branch.head" if value != "(detached)" => status.branch = Some(value.to_string()),
        "branch.upstream" => status.upstream = Some(value.to_string()),
        "branch.ab" => {
            let mut counts = value.split(' ').map(|n| n[1..].parse().unwrap_or(0));
            status.ahead = counts.next().unwrap_or(0);
            status.behind = counts.next().unwrap_or(0);
        }
        _ => {}
    }
}

/// One letter for the pair of index state and working tree state.
fn kind(states: &str) -> char {
    if states.contains('D') {
        'D'
    } else if states.contains('A') {
        'A'
    } else {
        'M'
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_every_kind_of_entry() {
        let z = "0".repeat(40);
        let text = [
            format!("# branch.oid {z}"),
            "# branch.head main".into(),
            "# branch.upstream origin/main".into(),
            "# branch.ab +2 -3".into(),
            format!("1 .M N... 100644 100644 100644 {z} {z} z with space.txt"),
            format!("1 D. N... 100644 000000 000000 {z} {z} gone"),
            format!("1 D. N... 100644 000000 000000 {z} {z} kept"),
            format!("2 RM N... 100644 100644 100644 {z} {z} R100 new name"),
            "old name".into(),
            format!("u UU N... 100644 100644 100644 100644 {z} {z} {z} both"),
            "? a new".into(),
            "? kept".into(),
            String::new(),
        ]
        .join("\0");
        let status = parse(&text);
        assert_eq!((status.ahead, status.behind), (2, 3));
        assert_eq!(status.branch.as_deref(), Some("main"));
        let files: Vec<_> = status.files.iter().map(|f| (f.path.as_str(), f.kind, f.untracked)).collect();
        assert_eq!(
            files,
            [("a new", 'A', true), ("both", 'U', false), ("gone", 'D', false), ("kept", 'M', true), ("new name", 'R', false), ("z with space.txt", 'M', false)]
        );
        assert_eq!(status.files[4].old_path.as_deref(), Some("old name"));
    }

    #[test]
    fn detached_and_empty() {
        let status = parse("# branch.oid (initial)\0# branch.head (detached)\0");
        assert_eq!(status, Status::default());
    }
}
