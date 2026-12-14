//! Local and remote branches, and how far each is from the current commit.

use crate::git;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Without git 2.41 every branch costs a command, so older ones go without numbers.
const MAX_COUNTED: usize = 100;

#[derive(Serialize, Debug, PartialEq)]
pub struct Branch {
    /// Without the remote's name.
    name: String,
    local: Option<Tip>,
    /// The upstream of the local branch, or the remote branch with the same name.
    remote: Option<Tip>,
    /// The current branch.
    current: bool,
    /// A main branch, which must not be deleted.
    main: bool,
    /// It had a remote branch, which was deleted there.
    gone: bool,
    /// Commits that only this branch or only HEAD has. None if unknown.
    ahead: Option<u32>,
    behind: Option<u32>,
    /// Commits to push to and to pull from `remote`.
    push: u32,
    pull: u32,
    /// When the newest commit was made, in seconds since 1970.
    time: i64,
}

#[derive(Serialize, Deserialize, Debug, PartialEq, Clone)]
pub struct Tip {
    name: String,
    commit: String,
    /// The remote and the ref there that a local branch follows, even if that was deleted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    follows: Option<(String, String)>,
}

pub fn load(repo: &str) -> Result<Vec<Branch>, String> {
    let text = git::read_text(
        repo,
        &[
            "for-each-ref",
            "--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(upstream)%00%(upstream:track,nobracket)%00%(HEAD)%00%(symref)%00%(upstream:remotename)%00%(upstream:remoteref)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    let mut branches = parse(&text);
    let default = default_branch(repo);
    for branch in &mut branches {
        branch.main = is_main(&branch.name, default.as_deref());
    }
    branches.sort_by_key(|b| (!b.current, -b.time));
    if git::resolve(repo, "HEAD").is_some() {
        count(repo, &mut branches);
    }
    Ok(branches)
}

/// The branch that the remote calls its default.
fn default_branch(repo: &str) -> Option<String> {
    let name = git::read_text(repo, &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]).ok()?;
    name.trim().strip_prefix("refs/remotes/origin/").map(str::to_string)
}

fn is_main(name: &str, default: Option<&str>) -> bool {
    name == "main" || name == "master" || Some(name) == default
}

/// Deletes local branches, merged or not. Their commits stay in the repo for a while (two
/// weeks by default), so `restore` can bring the branches back.
pub fn delete(repo: &str, branches: &[Tip]) -> Result<String, String> {
    let default = default_branch(repo);
    for branch in branches {
        if is_main(&branch.name, default.as_deref()) {
            return Err(format!("{} is a main branch. Nothing was deleted.", branch.name));
        }
        // Do not delete commits that the user has not seen.
        if git::resolve(repo, &format!("refs/heads/{}", branch.name)).as_ref() != Some(&branch.commit) {
            return Err(format!("{} has changed in the meantime. Nothing was deleted.", branch.name));
        }
    }
    let names = branches.iter().map(|b| b.name.as_str());
    git::act(repo, &["branch", "-D", "--"].into_iter().chain(names).collect::<Vec<_>>())
}

pub fn restore(repo: &str, branches: &[Tip]) -> Result<String, String> {
    for branch in branches {
        git::act(repo, &["branch", "--no-track", "--", &branch.name, &branch.commit])?;
        if let Some((remote, name)) = &branch.follows {
            git::act(repo, &["config", &format!("branch.{}.remote", branch.name), remote])?;
            git::act(repo, &["config", &format!("branch.{}.merge", branch.name), name])?;
        }
    }
    Ok(String::new())
}

fn parse(text: &str) -> Vec<Branch> {
    // Local branches come first, because refs are sorted by name.
    let refs: Vec<Vec<&str>> = text.lines().map(|l| l.split('\0').collect()).filter(|f: &Vec<_>| f.len() == 9 && f[6].is_empty()).collect();
    let remotes: HashMap<&str, &Vec<&str>> = refs.iter().filter(|f| f[0].starts_with("refs/remotes/")).map(|f| (f[0], f)).collect();
    let time = |f: &[&str]| f[2].parse::<i64>().unwrap_or(0);
    let tip = |f: &[&str], prefix: &str| Tip { name: f[0][prefix.len()..].to_string(), commit: f[1].to_string(), follows: (!f[7].is_empty()).then(|| (f[7].to_string(), f[8].to_string())) };

    let mut paired = HashSet::new();
    let mut branches = Vec::new();
    for f in &refs {
        let Some(name) = f[0].strip_prefix("refs/heads/") else { continue };
        let same_name = format!("refs/remotes/origin/{name}");
        let remote = remotes.get(f[3]).or_else(|| remotes.get(same_name.as_str()));
        if let Some(r) = remote {
            paired.insert(r[0]);
        }
        let track = |key: &str| f[4].split(", ").find_map(|t| t.strip_prefix(key)?.trim().parse().ok()).unwrap_or(0);
        branches.push(Branch {
            name: name.to_string(),
            local: Some(tip(f, "refs/heads/")),
            remote: remote.map(|r| tip(r, "refs/remotes/")),
            current: f[5] == "*",
            main: false,
            gone: f[4] == "gone" && remote.is_none(),
            ahead: None,
            behind: None,
            push: track("ahead"),
            pull: track("behind"),
            time: remote.map_or(0, |r| time(r)).max(time(f)),
        });
    }
    for f in &refs {
        let Some((_, name)) = f[0].strip_prefix("refs/remotes/").and_then(|n| n.split_once('/')) else { continue };
        if !paired.contains(f[0]) {
            branches.push(Branch {
                name: name.to_string(),
                local: None,
                remote: Some(tip(f, "refs/remotes/")),
                current: false,
                main: false,
                gone: false,
                ahead: None,
                behind: None,
                push: 0,
                pull: 0,
                time: time(f),
            });
        }
    }
    branches
}

fn count(repo: &str, branches: &mut [Branch]) {
    // One command for all, since git 2.41.
    let args = ["for-each-ref", "--format=%(objectname) %(ahead-behind:HEAD)", "refs/heads", "refs/remotes"];
    let all = git::read_text(repo, &args).ok();
    let known: Option<HashMap<&str, (u32, u32)>> = all.as_deref().map(|text| {
        let parse = |line: &str| -> Option<(u32, u32)> {
            let mut numbers = line.split(' ').map(|n| n.parse().ok());
            Some((numbers.next()??, numbers.next()??))
        };
        text.lines().filter_map(|l| l.split_once(' ')).filter_map(|(id, rest)| Some((id, parse(rest)?))).collect()
    });
    for branch in branches.iter_mut().take(if known.is_some() { usize::MAX } else { MAX_COUNTED }) {
        let Some(tip) = branch.local.as_ref().or(branch.remote.as_ref()) else { continue };
        let counts = match &known {
            Some(known) => known.get(tip.commit.as_str()).copied(),
            None => {
                let range = format!("{}...HEAD", tip.commit);
                git::read_text(repo, &["rev-list", "--left-right", "--count", &range, "--"])
                    .ok()
                    .and_then(|t| t.trim().split_once('\t').and_then(|(a, b)| Some((a.parse().ok()?, b.parse().ok()?))))
            }
        };
        (branch.ahead, branch.behind) = counts.unzip();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairs_local_and_remote_branches() {
        let text = [
            "refs/heads/main\0a\05\0refs/remotes/origin/main\0ahead 2, behind 1\0*\0\0origin\0refs/heads/main",
            "refs/heads/mine\0b\09\0refs/remotes/fork/theirs\0\0 \0\0fork\0refs/heads/theirs",
            "refs/heads/old\0c\01\0refs/remotes/origin/old\0gone\0 \0\0origin\0refs/heads/old",
            "refs/remotes/fork/theirs\0b\09\0\0\0 \0\0\0",
            "refs/remotes/origin/HEAD\0a\05\0\0\0 \0refs/remotes/origin/main\0\0",
            "refs/remotes/origin/feature/x\0d\07\0\0\0 \0\0\0",
            "refs/remotes/origin/main\0e\06\0\0\0 \0\0\0",
        ]
        .join("\n");
        let branches = parse(&text);
        let seen: Vec<_> = branches
            .iter()
            .map(|b| (b.name.as_str(), b.local.is_some(), b.remote.as_ref().map(|r| r.name.as_str()), b.push, b.pull, b.time))
            .collect();
        assert_eq!(
            seen,
            [
                ("main", true, Some("origin/main"), 2, 1, 6),
                ("mine", true, Some("fork/theirs"), 0, 0, 9),
                ("old", true, None, 0, 0, 1),
                ("feature/x", false, Some("origin/feature/x"), 0, 0, 7),
            ]
        );
        assert!(branches[0].current && !branches[1].current);
        assert_eq!(branches.iter().map(|b| b.gone).collect::<Vec<_>>(), [false, false, true, false]);
    }
}
