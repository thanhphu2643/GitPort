//! Everything that changes a repo. Each returns what git printed.

use crate::diff::File;
use crate::git::{act, read_text, resolve};

/// Commits these files as they are on disk. Other staged changes stay staged.
pub fn commit(repo: &str, message: &str, files: &[File]) -> Result<String, String> {
    if files.is_empty() {
        return Err("No files to commit".into());
    }
    let untracked: Vec<&str> = files.iter().filter(|f| f.untracked).map(|f| f.path.as_str()).collect();
    if !untracked.is_empty() {
        act(repo, &[&["add", "--"], &untracked[..]].concat())?;
    }
    let mut args = vec!["commit", "-m", message, "--only", "--"];
    args.extend(files.iter().flat_map(File::paths));
    act(repo, &args)
}

pub fn switch(repo: &str, branch: &str, create: bool) -> Result<String, String> {
    if branch.starts_with('-') {
        return Err("A branch name cannot start with -".into());
    }
    let args: &[&str] = if create { &["switch", "-c", branch] } else { &["switch", branch] };
    act(repo, args)
}

pub fn pull(repo: &str) -> Result<String, String> {
    act(repo, &["pull"])
}

/// The first push of a branch also sets its upstream.
pub fn push(repo: &str) -> Result<String, String> {
    if resolve(repo, "@{upstream}").is_some() {
        return act(repo, &["push"]);
    }
    let remotes = read_text(repo, &["remote"])?;
    let remote = remotes.lines().find(|r| *r == "origin").or(remotes.lines().next());
    act(repo, &["push", "--set-upstream", remote.ok_or("This repo has no remote")?, "HEAD"])
}

pub fn fetch(repo: &str) -> Result<String, String> {
    act(repo, &["fetch", "--all", "--prune"])
}
