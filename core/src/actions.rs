//! Everything that changes a repo. Each returns what git printed.

use crate::diff::File;
use crate::git::{act, is_id, read_text, resolve};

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

/// What a stash or a discard did, and the stash commit that brings the changes back.
#[derive(serde::Serialize)]
pub struct Stashed {
    text: String,
    commit: String,
}

/// Puts the changes in these files, or in all files when there are none, into a new stash.
/// Untracked files are included.
fn stash_files(repo: &str, message: &str, files: &[File]) -> Result<Stashed, String> {
    let before = resolve(repo, "refs/stash");
    // Stash runs without literal pathspecs (see `act`), so each path says so itself.
    let paths: Vec<String> = files.iter().flat_map(File::paths).map(|p| format!(":(literal){p}")).collect();
    let mut args = vec!["stash", "push", "--include-untracked", "-m", message];
    if !paths.is_empty() {
        args.push("--");
        args.extend(paths.iter().map(String::as_str));
    }
    let text = act(repo, &args)?;
    match resolve(repo, "refs/stash") {
        Some(commit) if Some(&commit) != before.as_ref() => Ok(Stashed { text, commit }),
        _ => Err(if text.is_empty() { "No changes to stash".into() } else { text }),
    }
}

pub fn stash(repo: &str, files: &[File]) -> Result<Stashed, String> {
    stash_files(repo, "Stashed by GitPort", files)
}

/// Throws the changes away. The stash commit stays in the object store until git cleans up,
/// so the changes can still be brought back.
pub fn discard(repo: &str, files: &[File]) -> Result<Stashed, String> {
    let stashed = stash_files(repo, "Discarded by GitPort", files)?;
    act(repo, &["stash", "drop", "--quiet", "stash@{0}"])?;
    Ok(Stashed { text: String::new(), ..stashed })
}

/// Applies a stash commit with its staged changes, and drops it from the list if it is there.
pub fn unstash(repo: &str, commit: &str) -> Result<String, String> {
    if !is_id(commit) {
        return Err("Not a stash".into());
    }
    let text = act(repo, &["stash", "apply", "--index", commit])?;
    let list = read_text(repo, &["stash", "list", "--format=%H %gd"]).unwrap_or_default();
    if let Some((_, name)) = list.lines().filter_map(|l| l.split_once(' ')).find(|(id, _)| *id == commit) {
        act(repo, &["stash", "drop", "--quiet", name])?;
    }
    Ok(text)
}

fn check_commit(commit: &str) -> Result<(), String> {
    if is_id(commit) { Ok(()) } else { Err("Not a commit id".into()) }
}

fn check_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.starts_with('-') {
        Err("A name cannot be empty or start with -".into())
    } else {
        Ok(())
    }
}

pub fn create_branch(repo: &str, name: &str, commit: &str, switch: bool) -> Result<String, String> {
    check_name(name)?;
    check_commit(commit)?;
    if switch { act(repo, &["switch", "-c", name, commit]) } else { act(repo, &["branch", "--", name, commit]) }
}

/// A tag with a message is annotated, one without is lightweight.
pub fn create_tag(repo: &str, name: &str, commit: &str, message: &str) -> Result<String, String> {
    check_name(name)?;
    check_commit(commit)?;
    if message.trim().is_empty() {
        act(repo, &["tag", "--", name, commit])
    } else {
        act(repo, &["tag", "-a", "-m", message, "--", name, commit])
    }
}

/// The arguments that pick the first parent when the commit is a merge.
fn mainline(repo: &str, commit: &str) -> Result<Vec<&'static str>, String> {
    let line = read_text(repo, &["rev-list", "--parents", "-n", "1", commit])?;
    Ok(if line.split_whitespace().count() > 2 { vec!["-m", "1"] } else { vec![] })
}

pub fn cherry_pick(repo: &str, commit: &str) -> Result<String, String> {
    check_commit(commit)?;
    let mut args = vec!["cherry-pick"];
    args.extend(mainline(repo, commit)?);
    args.push(commit);
    act(repo, &args)
}

pub fn revert(repo: &str, commit: &str) -> Result<String, String> {
    check_commit(commit)?;
    let mut args = vec!["revert", "--no-edit"];
    args.extend(mainline(repo, commit)?);
    args.push(commit);
    act(repo, &args)
}

#[derive(serde::Deserialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum ResetMode {
    Soft,
    Mixed,
    Hard,
}

pub fn reset(repo: &str, commit: &str, mode: ResetMode) -> Result<String, String> {
    check_commit(commit)?;
    let flag = match mode {
        ResetMode::Soft => "--soft",
        ResetMode::Mixed => "--mixed",
        ResetMode::Hard => "--hard",
    };
    act(repo, &["reset", "--quiet", flag, commit])
}

/// Gives the last commit a new message. Staged changes stay out of it.
pub fn reword(repo: &str, message: &str) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err("The message cannot be empty".into());
    }
    act(repo, &["commit", "--amend", "--only", "--allow-empty", "--quiet", "-m", message])
}

pub fn detach(repo: &str, commit: &str) -> Result<String, String> {
    check_commit(commit)?;
    act(repo, &["switch", "--detach", commit])
}

/// The name, like stash@{2}, of the stash with this commit.
fn stash_name(repo: &str, commit: &str) -> Result<String, String> {
    check_commit(commit)?;
    let list = read_text(repo, &["stash", "list", "--format=%H %gd"])?;
    list.lines()
        .filter_map(|l| l.split_once(' '))
        .find(|(id, _)| *id == commit)
        .map(|(_, name)| name.to_string())
        .ok_or_else(|| "This stash is gone".into())
}

pub fn apply_stash(repo: &str, commit: &str) -> Result<String, String> {
    stash_name(repo, commit)?;
    act(repo, &["stash", "apply", "--index", commit])
}

/// The stash commit stays in the object store, so `restore_stash` can put it back.
pub fn drop_stash(repo: &str, commit: &str) -> Result<String, String> {
    let name = stash_name(repo, commit)?;
    act(repo, &["stash", "drop", "--quiet", &name])
}

pub fn restore_stash(repo: &str, commit: &str, message: &str) -> Result<String, String> {
    check_commit(commit)?;
    act(repo, &["stash", "store", "-m", message, commit])
}

/// Stops a merge, cherry-pick or revert that stopped at a conflict.
pub fn abort(repo: &str) -> Result<String, String> {
    let command = [("MERGE_HEAD", "merge"), ("CHERRY_PICK_HEAD", "cherry-pick"), ("REVERT_HEAD", "revert")]
        .into_iter()
        .find(|(head, _)| resolve(repo, head).is_some())
        .map(|(_, command)| command)
        .ok_or("Nothing to abort")?;
    act(repo, &[command, "--abort"])
}
