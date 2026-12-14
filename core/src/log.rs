//! Commits and refs.

use crate::git;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Serialize)]
pub struct Log {
    commits: Vec<Commit>,
    refs: Vec<Ref>,
}

#[derive(Serialize)]
struct Commit {
    id: String,
    parents: Vec<String>,
    author: String,
    email: String,
    /// Seconds since 1970.
    time: i64,
    message: String,
    /// Such as "stash@{0}" when this is a stash.
    #[serde(skip_serializing_if = "Option::is_none")]
    stash: Option<String>,
}

#[derive(Serialize)]
struct Ref {
    kind: &'static str,
    name: String,
    commit: String,
}

const EVERYTHING: [&str; 3] = ["--branches", "--remotes", "--tags"];

pub fn load(repo: &str, limit: u32) -> Result<Log, String> {
    let refs = load_refs(repo)?;
    let head = git::resolve(repo, "HEAD");
    if head.is_none() && refs.is_empty() {
        return Ok(Log { commits: Vec::new(), refs });
    }

    let stashes = load_stashes(repo);
    let names: HashMap<&str, &str> = stashes.iter().map(|s| (s.id.as_str(), s.name.as_str())).collect();
    // git keeps the index and the untracked files of a stash in helper commits.
    let helpers: HashSet<&str> = stashes.iter().flat_map(|s| s.helpers.iter().map(String::as_str)).collect();

    let count = format!("--max-count={}", limit as usize + helpers.len());
    let mut args = vec!["log", "-z", "--date-order", &count, "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%B"];
    args.extend(EVERYTHING);
    args.extend(head.as_deref());
    args.extend(stashes.iter().map(|s| s.id.as_str()));
    args.push("--");
    let out = git::read(repo, &args)?;

    let text = String::from_utf8_lossy(&out);
    let mut commits: Vec<Commit> = text.split('\0').filter_map(parse_commit).collect();
    commits.retain(|c| !helpers.contains(c.id.as_str()));
    commits.truncate(limit as usize);
    for commit in &mut commits {
        if let Some(name) = names.get(commit.id.as_str()) {
            commit.stash = Some(name.to_string());
            commit.parents.truncate(1);
        }
    }
    Ok(Log { commits, refs })
}

fn parse_commit(record: &str) -> Option<Commit> {
    let mut fields = record.splitn(6, '\x1f');
    let mut next = || fields.next();
    Some(Commit {
        id: next()?.trim().to_string(),
        parents: next()?.split_whitespace().map(String::from).collect(),
        author: next()?.to_string(),
        email: next()?.to_string(),
        time: next()?.parse().ok()?,
        message: next()?.trim_end().to_string(),
        stash: None,
    })
}

fn load_refs(repo: &str) -> Result<Vec<Ref>, String> {
    // *objectname is the commit behind an annotated tag; symref skips origin/HEAD.
    let text = git::read_text(
        repo,
        &["for-each-ref", "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(symref)", "refs/heads", "refs/remotes", "refs/tags"],
    )?;
    let parse = |line: &str| {
        let fields: Vec<&str> = line.split('\0').collect();
        let [full, object, peeled, ""] = fields[..] else { return None };
        let kinds = [("refs/heads/", "branch"), ("refs/remotes/", "remote"), ("refs/tags/", "tag")];
        let (name, kind) = kinds.iter().find_map(|(prefix, kind)| Some((full.strip_prefix(prefix)?, *kind)))?;
        let commit = if peeled.is_empty() { object } else { peeled };
        Some(Ref { kind, name: name.to_string(), commit: commit.to_string() })
    };
    Ok(text.lines().filter_map(parse).collect())
}

struct Stash {
    id: String,
    name: String,
    helpers: Vec<String>,
}

fn load_stashes(repo: &str) -> Vec<Stash> {
    let text = git::read_text(repo, &["stash", "list", "--format=%H%x1f%gd%x1f%P"]).unwrap_or_default();
    text.lines()
        .filter_map(|line| {
            let mut fields = line.split('\x1f');
            Some(Stash {
                id: fields.next()?.to_string(),
                name: fields.next()?.to_string(),
                helpers: fields.next()?.split(' ').skip(1).map(String::from).collect(),
            })
        })
        .collect()
}

#[derive(Serialize)]
pub struct FileMatch {
    commit: String,
    files: Vec<String>,
}

/// Commits among the newest `limit` that touch a file whose path contains `text`.
pub fn find_files(repo: &str, text: &str, limit: u32) -> Result<Vec<FileMatch>, String> {
    if git::resolve(repo, "HEAD").is_none() {
        return Ok(Vec::new());
    }
    let count = format!("--max-count={limit}");
    let mut args = vec!["log", "-z", "--date-order", &count, "--name-only", "--format=%x01%H"];
    args.extend(EVERYTHING);
    args.extend(["HEAD", "--"]);
    let out = git::read(repo, &args)?;
    Ok(match_files(&String::from_utf8_lossy(&out), &text.to_lowercase()))
}

fn match_files(output: &str, wanted: &str) -> Vec<FileMatch> {
    let mut found: Vec<FileMatch> = Vec::new();
    // Every commit starts with \x01 and its id; file names follow, separated by NUL.
    for block in output.split('\x01').skip(1) {
        let end = block.find(|c: char| !c.is_ascii_hexdigit()).unwrap_or(block.len());
        let (id, names) = block.split_at(end);
        let files: Vec<String> = names
            .split('\0')
            .map(|n| n.trim_start_matches('\n'))
            .filter(|n| !n.is_empty() && n.to_lowercase().contains(wanted))
            .map(String::from)
            .collect();
        if !files.is_empty() {
            found.push(FileMatch { commit: id.to_string(), files });
        }
    }
    found
}
