//! Pulls, and the ways out when both sides have commits that the other does not.

use crate::git::{act, read_text, resolve};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Serialize)]
pub struct Pulled {
    text: String,
    /// Nothing was pulled, because git cannot know how to bring the two sides together.
    diverged: Option<Diverged>,
}

#[derive(Serialize)]
pub struct Diverged {
    branch: String,
    upstream: String,
    /// Commits that only the branch or only its upstream has.
    ahead: usize,
    behind: usize,
    /// How many of `ahead` the upstream has too, with another id. Many mean that the history
    /// of the upstream was rewritten.
    copies: usize,
    /// The branch that `Reconcile::Take` would keep the local version in.
    backup: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reconcile {
    Merge,
    Rebase,
    /// Make the branch the same as its upstream and keep the local version in a new branch.
    Take,
}

pub fn pull(repo: &str) -> Result<Pulled, String> {
    match act(repo, &["pull"]) {
        Ok(text) => Ok(Pulled { text, diverged: None }),
        // The second one is for pull.ff=only.
        Err(e) if e.contains("Need to specify how to reconcile") || e.contains("Not possible to fast-forward") => {
            Ok(Pulled { text: String::new(), diverged: Some(compare(repo)?) })
        }
        Err(e) => Err(e),
    }
}

fn sides(repo: &str) -> Result<(String, String), String> {
    let name = |of: &str| read_text(repo, &["rev-parse", "--abbrev-ref", of]).map(|n| n.trim().to_string());
    Ok((name("HEAD")?, name("@{upstream}")?))
}

fn compare(repo: &str) -> Result<Diverged, String> {
    let (branch, upstream) = sides(repo)?;
    // A commit keeps its author, its date and its title when history is rewritten.
    let only = |range: &str| read_text(repo, &["log", "--format=%an%x00%at%x00%s", range, "--"]);
    let (ours, theirs) = (only("@{upstream}..HEAD")?, only("HEAD..@{upstream}")?);
    let known: HashSet<&str> = theirs.lines().collect();
    Ok(Diverged {
        ahead: ours.lines().count(),
        behind: theirs.lines().count(),
        copies: ours.lines().filter(|c| known.contains(c)).count(),
        backup: backup_name(repo, &branch),
        branch,
        upstream,
    })
}

fn backup_name(repo: &str, branch: &str) -> String {
    let free = |name: &String| resolve(repo, &format!("refs/heads/{name}")).is_none();
    let numbered = (2..).map(|n| format!("{branch}-old-{n}"));
    std::iter::once(format!("{branch}-old")).chain(numbered).find(free).expect("some number is free")
}

pub fn reconcile(repo: &str, how: Reconcile) -> Result<String, String> {
    // Never abort a merge that somebody started in a terminal.
    if resolve(repo, "MERGE_HEAD").is_some() {
        return Err("A merge is in progress. Finish it first.".into());
    }
    let (branch, upstream) = sides(repo)?;
    match how {
        Reconcile::Merge => or_abort(repo, "merge", &["merge", "--no-edit", &upstream]),
        Reconcile::Rebase => or_abort(repo, "rebase", &["rebase", &upstream]),
        Reconcile::Take => {
            let backup = backup_name(repo, &branch);
            act(repo, &["branch", "--no-track", "--", &backup, "HEAD"])?;
            // --keep refuses if it would overwrite changes that are not committed.
            if let Err(e) = act(repo, &["reset", "--keep", &upstream]) {
                act(repo, &["branch", "-D", "--", &backup])?;
                return Err(e);
            }
            Ok(format!("{branch} is now the same as {upstream}. Your version is in the branch {backup}."))
        }
    }
}

/// GitPort cannot resolve conflicts, so it does not leave a repo in the middle of one.
fn or_abort(repo: &str, what: &str, args: &[&str]) -> Result<String, String> {
    act(repo, args).map_err(|e| {
        let files = read_text(repo, &["diff", "--name-only", "--diff-filter=U"]).unwrap_or_default();
        if files.is_empty() {
            // It did not start, or a hook refused it.
            let _ = act(repo, &[what, "--abort"]);
            return e;
        }
        match act(repo, &[what, "--abort"]) {
            Ok(_) => format!("Both sides changed the same lines, so nothing was changed here. To resolve it, run git {} in a terminal.\n\n{}", args.join(" "), files.trim()),
            Err(abort) => format!("{e}\n{abort}"),
        }
    })
}
