//! Which files changed, and how.

use crate::git;
use serde::{Deserialize, Serialize};

const MAX_LINES: usize = 50_000;

/// A file as the app got it from `status` or `commit_files`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct File {
    pub path: String,
    pub old_path: Option<String>,
    #[serde(default)]
    pub untracked: bool,
}

impl File {
    /// Both names of a renamed file.
    pub fn paths(&self) -> impl Iterator<Item = &str> {
        self.old_path.as_deref().into_iter().chain([self.path.as_str()])
    }
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommitFile {
    path: String,
    old_path: Option<String>,
    kind: char,
}

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Diff {
    binary: bool,
    /// Too long to show in full.
    truncated: bool,
    hunks: Vec<Hunk>,
}

#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Hunk {
    title: String,
    old_start: u32,
    new_start: u32,
    /// The first character is '+', '-' or ' '.
    lines: Vec<String>,
}

/// What to compare a commit with: its first parent, or nothing for a first commit.
fn revisions(repo: &str, commit: &str) -> Result<Vec<String>, String> {
    if !git::is_id(commit) {
        return Err("Not a commit id".into());
    }
    Ok(match git::resolve(repo, &format!("{commit}^1")) {
        Some(parent) => vec![parent, commit.to_string()],
        None => vec!["--root".to_string(), "--no-commit-id".to_string(), commit.to_string()],
    })
}

pub fn commit_files(repo: &str, commit: &str) -> Result<Vec<CommitFile>, String> {
    let revisions = revisions(repo, commit)?;
    let mut args = vec!["diff-tree", "-r", "-z", "--find-renames", "--name-status"];
    args.extend(revisions.iter().map(String::as_str));
    Ok(parse_names(&String::from_utf8_lossy(&git::read(repo, &args)?)))
}

fn parse_names(text: &str) -> Vec<CommitFile> {
    let mut files = Vec::new();
    let mut parts = text.split('\0');
    while let Some(kind) = parts.next().and_then(|state| state.chars().next()) {
        // "R090" is followed by the old and the new name.
        let old_path = if kind == 'R' { parts.next().map(String::from) } else { None };
        let Some(path) = parts.next() else { break };
        // A changed type, such as a file that became a link, is shown as modified.
        let kind = if kind == 'T' { 'M' } else { kind };
        files.push(CommitFile { path: path.to_string(), old_path, kind });
    }
    files
}

const PLAIN: [&str; 6] = ["--patch", "--no-color", "--no-ext-diff", "--no-textconv", "--find-renames", "--unified=4"];

pub fn commit_diff(repo: &str, commit: &str, file: &File) -> Result<Diff, String> {
    let revisions = revisions(repo, commit)?;
    let mut args = vec!["diff-tree", "-r"];
    args.extend(PLAIN);
    args.extend(revisions.iter().map(String::as_str));
    args.push("--");
    args.extend(file.paths());
    Ok(parse_patch(&git::read(repo, &args)?))
}

/// The file on disk compared with HEAD, staged or not.
pub fn working_diff(repo: &str, file: &File) -> Result<Diff, String> {
    let mut args = vec!["diff"];
    args.extend(PLAIN);
    if file.untracked {
        args.extend(["--no-index", "--", "/dev/null", &file.path]);
        // Exit status 1 only says that the files differ.
        return Ok(parse_patch(&git::read_allowing(repo, &args, 1)?));
    }
    let base = match git::resolve(repo, "HEAD") {
        Some(head) => head,
        None => git::read_text(repo, &["hash-object", "-t", "tree", "/dev/null"])?.trim().to_string(),
    };
    args.extend([base.as_str(), "--"]);
    args.extend(file.paths());
    Ok(parse_patch(&git::read(repo, &args)?))
}

fn parse_patch(patch: &[u8]) -> Diff {
    let mut diff = Diff::default();
    // Lines the current hunk still has to come, so that content is never taken for a header.
    let (mut old_left, mut new_left) = (0u32, 0u32);
    let mut total = 0;

    for line in patch.split(|b| *b == b'\n') {
        if old_left == 0 && new_left == 0 {
            if line.starts_with(b"Binary files ") {
                diff.binary = true;
            } else if let Some((hunk, old, new)) = parse_hunk_title(&String::from_utf8_lossy(line)) {
                diff.hunks.push(hunk);
                (old_left, new_left) = (old, new);
            }
            continue;
        }
        match line.first() {
            Some(b'+') => new_left = new_left.saturating_sub(1),
            Some(b'-') => old_left = old_left.saturating_sub(1),
            Some(b'\\') => continue, // "\ No newline at end of file"
            _ => {
                old_left = old_left.saturating_sub(1);
                new_left = new_left.saturating_sub(1);
            }
        }
        total += 1;
        if total > MAX_LINES {
            diff.truncated = true;
            break;
        }
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if let Some(hunk) = diff.hunks.last_mut() {
            hunk.lines.push(String::from_utf8_lossy(line).into_owned());
        }
    }
    diff
}

/// Reads `@@ -10,2 +10,3 @@ fn main()`, where a missing count means one line.
fn parse_hunk_title(line: &str) -> Option<(Hunk, u32, u32)> {
    let ranges = line.strip_prefix("@@ -")?.split_once(" @@")?.0;
    let (old, new) = ranges.split_once(" +")?;
    let range = |text: &str| -> Option<(u32, u32)> {
        let (start, count) = text.split_once(',').unwrap_or((text, "1"));
        Some((start.parse().ok()?, count.parse().ok()?))
    };
    let ((old_start, old_count), (new_start, new_count)) = (range(old)?, range(new)?);
    Some((Hunk { title: line.to_string(), old_start, new_start, lines: Vec::new() }, old_count, new_count))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_that_looks_like_headers_stays_content() {
        let patch = b"diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@ ctx\n--- old\n+@@ -9 +9 @@\n same\r\n\\ No newline at end of file\n@@ -8 +8 @@\n-a\n+b\n";
        let diff = parse_patch(patch);
        assert_eq!(diff.hunks.len(), 2);
        assert_eq!(diff.hunks[0].lines, ["--- old", "+@@ -9 +9 @@", " same"]);
        assert_eq!((diff.hunks[1].old_start, diff.hunks[1].lines.len()), (8, 2));
    }

    #[test]
    fn names() {
        let files = parse_names("M\0a\0R100\0old\0new\0T\0link\0");
        assert_eq!(files.iter().map(|f| (f.kind, f.path.as_str())).collect::<Vec<_>>(), [('M', "a"), ('R', "new"), ('M', "link")]);
        assert!(parse_names("").is_empty());
    }
}
