//! Talks to the real binary about real repos.

use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

struct Core {
    child: Child,
    stdin: Option<ChildStdin>,
    stdout: BufReader<ChildStdout>,
    dir: PathBuf,
}

impl Core {
    fn start(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("gitport-core-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("gitconfig"), "[user]\nname = Test\nemail = t@example.com\n[init]\ndefaultBranch = main\n").unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_gitport-core"))
            .env("GIT_CONFIG_GLOBAL", dir.join("gitconfig"))
            .env("HOME", &dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take();
        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        let mut ready = String::new();
        stdout.read_line(&mut ready).unwrap();
        assert_eq!(ready, "GITPORT-READY\n");
        Self { child, stdin, stdout, dir }
    }

    fn ask(&mut self, request: Value) -> Result<Value, String> {
        writeln!(self.stdin.as_mut().unwrap(), "{request}").unwrap();
        let mut line = String::new();
        self.stdout.read_line(&mut line).unwrap();
        let mut reply: Value = serde_json::from_str(&line).unwrap();
        match reply.get("err") {
            Some(e) => Err(e.as_str().unwrap().to_string()),
            None => Ok(reply["ok"].take()),
        }
    }

    fn git(&self, repo: &Path, args: &[&str]) -> String {
        let ok = Command::new("git").current_dir(repo).args(args).env("GIT_CONFIG_GLOBAL", self.dir.join("gitconfig")).output().unwrap();
        assert!(ok.status.success(), "{args:?}: {}", String::from_utf8_lossy(&ok.stderr));
        String::from_utf8(ok.stdout).unwrap()
    }
}

impl Drop for Core {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn a_repo_from_the_first_commit_to_a_push() {
    let mut core = Core::start("life");
    let origin = core.dir.join("origin.git");
    let path = core.dir.join("work/app");
    fs::create_dir_all(&path).unwrap();
    core.git(&core.dir, &["init", "-q", "--bare", "origin.git"]);
    core.git(&path, &["init", "-q"]);
    let repo = path.to_str().unwrap().to_string();

    // Nothing committed yet.
    let found = core.ask(json!({"id": 1, "do": "find_repos", "root": core.dir.join("work")})).unwrap();
    assert_eq!(found, json!([repo]));
    let log = core.ask(json!({"id": 2, "do": "log", "repo": repo, "limit": 10})).unwrap();
    assert_eq!(log, json!({"commits": [], "refs": []}));

    // A file name that would be a pattern, and one that must stay out.
    fs::create_dir(path.join("app")).unwrap();
    fs::write(path.join("app/[id].tsx"), "one\n").unwrap();
    fs::write(path.join("app/i.tsx"), "other\n").unwrap();
    let file = json!({"path": "app/[id].tsx", "untracked": true});
    let diff = core.ask(json!({"id": 3, "do": "working_diff", "repo": repo, "file": file})).unwrap();
    assert_eq!(diff["hunks"][0]["lines"], json!(["+one"]));
    core.ask(json!({"id": 4, "do": "commit", "repo": repo, "message": "first\n\nbody", "files": [file]})).unwrap();

    let status = core.ask(json!({"id": 5, "do": "status", "repo": repo})).unwrap();
    assert_eq!(status["files"], json!([{"path": "app/i.tsx", "oldPath": null, "kind": "A", "untracked": true}]));
    assert_eq!((&status["branch"], &status["upstream"]), (&json!("main"), &Value::Null));
    let head = status["head"].as_str().unwrap().to_string();

    // The first commit has no parent to compare with.
    let files = core.ask(json!({"id": 6, "do": "commit_files", "repo": repo, "commit": head})).unwrap();
    assert_eq!(files, json!([{"path": "app/[id].tsx", "oldPath": null, "kind": "A"}]));
    let diff = core.ask(json!({"id": 7, "do": "commit_diff", "repo": repo, "commit": head, "file": files[0]})).unwrap();
    assert_eq!(diff["hunks"][0]["lines"], json!(["+one"]));

    // Push sets the upstream; afterwards ahead is counted.
    assert!(core.ask(json!({"id": 8, "do": "push", "repo": repo})).unwrap_err().contains("no remote"));
    core.git(&path, &["remote", "add", "origin", origin.to_str().unwrap()]);
    core.ask(json!({"id": 9, "do": "push", "repo": repo})).unwrap();
    core.git(&path, &["mv", "app/[id].tsx", "b c.tsx"]);
    let status = core.ask(json!({"id": 10, "do": "status", "repo": repo})).unwrap();
    let renamed = status["files"][1].clone();
    assert_eq!((&renamed["kind"], &renamed["oldPath"]), (&json!("R"), &json!("app/[id].tsx")));
    core.ask(json!({"id": 11, "do": "commit", "repo": repo, "message": "rename", "files": [renamed]})).unwrap();
    let status = core.ask(json!({"id": 12, "do": "status", "repo": repo})).unwrap();
    assert_eq!((&status["ahead"], &status["behind"], &status["upstream"]), (&json!(1), &json!(0), &json!("origin/main")));

    let found = core.ask(json!({"id": 13, "do": "find_files", "repo": repo, "text": "B C", "limit": 10})).unwrap();
    assert_eq!(found[0]["files"], json!(["b c.tsx"]));
}

#[test]
fn stashes_merges_worktrees_and_conflicts() {
    let mut core = Core::start("shapes");
    let path = core.dir.join("app");
    fs::create_dir(&path).unwrap();
    let repo = path.to_str().unwrap().to_string();
    core.git(&path, &["init", "-q"]);
    let commit = |core: &Core, text: &str, message: &str| {
        fs::write(path.join("a"), text).unwrap();
        core.git(&path, &["add", "a"]);
        core.git(&path, &["commit", "-qm", message]);
    };
    commit(&core, "1\n", "base");
    core.ask(json!({"id": 1, "do": "switch", "repo": repo, "branch": "side", "create": true})).unwrap();
    commit(&core, "side\n", "side");
    core.ask(json!({"id": 2, "do": "switch", "repo": repo, "branch": "main", "create": false})).unwrap();
    core.git(&path, &["tag", "-a", "v1", "-m", "v1"]);
    fs::write(path.join("a"), "stashed\n").unwrap();
    core.git(&path, &["stash", "-q"]);

    let log = core.ask(json!({"id": 3, "do": "log", "repo": repo, "limit": 10})).unwrap();
    let commits = log["commits"].as_array().unwrap();
    assert_eq!(commits.len(), 3, "the helper commit of a stash is hidden");
    let base = commits.iter().find(|c| c["message"] == "base").unwrap()["id"].clone();
    let stash = commits.iter().find(|c| c["stash"] == "stash@{0}").unwrap();
    assert_eq!(stash["parents"], json!([base]));
    let tag = log["refs"].as_array().unwrap().iter().find(|r| r["kind"] == "tag").unwrap().clone();
    assert_eq!(tag["commit"], base);

    // A worktree keeps its refs elsewhere.
    core.git(&path, &["worktree", "add", "-q", "-b", "tree", "../tree"]);
    let status = core.ask(json!({"id": 4, "do": "status", "repo": core.dir.join("tree")})).unwrap();
    assert_eq!(status["branch"], "tree");

    commit(&core, "main\n", "main");
    let _ = Command::new("git").current_dir(&path).args(["merge", "-q", "side"]).output();
    let status = core.ask(json!({"id": 5, "do": "status", "repo": repo})).unwrap();
    assert_eq!((&status["merging"], &status["files"][0]["kind"]), (&json!(true), &json!("U")));
    let diff = core.ask(json!({"id": 6, "do": "working_diff", "repo": repo, "file": status["files"][0]})).unwrap();
    assert!(!diff["hunks"].as_array().unwrap().is_empty());
}

#[test]
fn branches_clones_and_new_repos() {
    let mut core = Core::start("branches");
    let made = core.ask(json!({"id": 1, "do": "create", "path": "~/new/app"})).unwrap();
    let path = core.dir.join("new/app");
    assert_eq!(made, json!(path));
    assert!(core.ask(json!({"id": 2, "do": "create", "path": "~/new/app"})).unwrap_err().contains("already"));
    assert!(core.ask(json!({"id": 3, "do": "create", "path": "new"})).unwrap_err().contains("full path"));
    assert_eq!(core.ask(json!({"id": 4, "do": "branches", "repo": path})).unwrap(), json!([]));
    for message in ["one", "two"] {
        core.git(&path, &["commit", "-q", "--allow-empty", "-m", message]);
    }
    core.git(&path, &["switch", "-qc", "feature/x", "HEAD~1"]);
    core.git(&path, &["commit", "-q", "--allow-empty", "-m", "x"]);
    core.git(&path, &["switch", "-q", "main"]);

    let cloned = core.ask(json!({"id": 5, "do": "clone", "url": format!("{}/", path.display()), "folder": "~/copies"})).unwrap();
    assert_eq!(cloned, json!(core.dir.join("copies/app")));
    assert!(core.ask(json!({"id": 6, "do": "clone", "url": path, "folder": "~/copies"})).unwrap_err().contains("already exists"));
    assert!(core.ask(json!({"id": 7, "do": "clone", "url": "--upload-pack=x", "folder": "~"})).is_err());

    let branches = core.ask(json!({"id": 8, "do": "branches", "repo": cloned})).unwrap();
    assert_eq!(branches.as_array().unwrap().len(), 2);
    assert_eq!((&branches[0]["name"], &branches[0]["current"], &branches[0]["remote"]["name"]), (&json!("main"), &json!(true), &json!("origin/main")));
    let x = &branches[1];
    assert_eq!((&x["name"], &x["local"], &x["ahead"], &x["behind"]), (&json!("feature/x"), &Value::Null, &json!(1), &json!(1)));
    // Switching to a remote branch makes a local one that follows it.
    core.ask(json!({"id": 9, "do": "switch", "repo": cloned, "branch": "feature/x", "create": false})).unwrap();
    let branches = core.ask(json!({"id": 10, "do": "branches", "repo": cloned})).unwrap();
    assert_eq!((&branches[0]["name"], &branches[0]["remote"]["name"]), (&json!("feature/x"), &json!("origin/feature/x")));

    // Delete a branch with a commit of its own, and bring it back.
    core.ask(json!({"id": 12, "do": "switch", "repo": cloned, "branch": "main", "create": false})).unwrap();
    let before = core.ask(json!({"id": 13, "do": "branches", "repo": cloned})).unwrap();
    let mut wrong = before[1]["local"].clone();
    wrong["commit"] = before[0]["local"]["commit"].clone();
    assert!(core.ask(json!({"id": 14, "do": "delete_branches", "repo": cloned, "branches": [wrong]})).unwrap_err().contains("changed"));
    assert!(core.ask(json!({"id": 15, "do": "delete_branches", "repo": cloned, "branches": [before[0]["local"]]})).is_err(), "the current branch stays");
    let tips = json!([before[1]["local"]]);
    core.ask(json!({"id": 16, "do": "delete_branches", "repo": cloned, "branches": tips})).unwrap();
    assert_eq!(core.ask(json!({"id": 17, "do": "branches", "repo": cloned})).unwrap()[1]["local"], Value::Null);
    core.ask(json!({"id": 18, "do": "restore_branches", "repo": cloned, "branches": tips})).unwrap();
    assert_eq!(core.ask(json!({"id": 19, "do": "branches", "repo": cloned})).unwrap()[1]["local"], before[1]["local"]);

    // The main branch stays, also when another one is open.
    core.ask(json!({"id": 20, "do": "switch", "repo": cloned, "branch": before[1]["name"], "create": false})).unwrap();
    let main = before[0]["local"].clone();
    assert_eq!((&before[0]["main"], &before[1]["main"]), (&json!(true), &json!(false)));
    assert!(core.ask(json!({"id": 21, "do": "delete_branches", "repo": cloned, "branches": [main]})).unwrap_err().contains("main branch"));
    assert!(core.ask(json!({"id": 22, "do": "branches", "repo": cloned})).unwrap().as_array().unwrap().iter().any(|b| b["local"] == main));

    let found = core.ask(json!({"id": 11, "do": "find_repos", "root": "~"})).unwrap();
    assert_eq!(found.as_array().unwrap().len(), 2);
}

#[test]
fn a_pull_when_both_sides_have_commits() {
    let mut core = Core::start("diverged");
    core.git(&core.dir, &["init", "-q", "--bare", "origin.git"]);
    let (a, b) = (core.dir.join("a"), core.dir.join("b"));
    let commit = |core: &Core, repo: &Path, file: &str, text: &str| {
        fs::write(repo.join(file), text).unwrap();
        core.git(repo, &["add", "."]);
        core.git(repo, &["commit", "-qm", &format!("{file} {text}")]);
    };
    core.git(&core.dir, &["clone", "-q", "origin.git", "a"]);
    commit(&core, &a, "base", "1");
    commit(&core, &a, "base", "2");
    core.git(&a, &["push", "-q", "origin", "main"]);
    core.git(&core.dir, &["clone", "-q", "origin.git", "b"]);
    let id = |repo: &Path, name: &str| {
        let out = Command::new("git").current_dir(repo).args(["rev-parse", name]).output().unwrap();
        String::from_utf8(out.stdout).unwrap().trim().to_string()
    };

    commit(&core, &a, "theirs", "1");
    core.git(&a, &["push", "-q", "origin", "main"]);
    commit(&core, &b, "ours", "1");
    let start = id(&b, "HEAD");
    let pulled = core.ask(json!({"id": 1, "do": "pull", "repo": b})).unwrap();
    assert_eq!(pulled["diverged"], json!({"branch": "main", "upstream": "origin/main", "ahead": 1, "behind": 1, "copies": 0, "backup": "main-old"}));
    assert_eq!(id(&b, "HEAD"), start);

    core.ask(json!({"id": 2, "do": "reconcile", "repo": b, "how": "merge"})).unwrap();
    assert_eq!((id(&b, "HEAD^1"), id(&b, "HEAD^2")), (start.clone(), id(&b, "origin/main")));
    core.git(&b, &["reset", "-q", "--hard", &start]);
    core.ask(json!({"id": 3, "do": "reconcile", "repo": b, "how": "rebase"})).unwrap();
    assert_eq!(id(&b, "HEAD^"), id(&b, "origin/main"));
    core.git(&b, &["reset", "-q", "--hard", &start]);

    // A conflict leaves everything as it was, also changes that are not committed.
    commit(&core, &b, "theirs", "other");
    let conflicting = id(&b, "HEAD");
    fs::write(b.join("base"), "unsaved").unwrap();
    let e = core.ask(json!({"id": 4, "do": "reconcile", "repo": b, "how": "merge"})).unwrap_err();
    assert!(e.contains("nothing was changed") && e.ends_with("theirs"), "{e}");
    assert!(core.ask(json!({"id": 5, "do": "reconcile", "repo": b, "how": "rebase"})).is_err());
    assert_eq!((id(&b, "HEAD"), fs::read_to_string(b.join("base")).unwrap()), (conflicting.clone(), "unsaved".to_string()));
    core.git(&b, &["restore", "base"]);
    assert!(core.ask(json!({"id": 6, "do": "reconcile", "repo": b, "how": "rebase"})).unwrap_err().contains("nothing was changed"));
    let status = core.ask(json!({"id": 7, "do": "status", "repo": b})).unwrap();
    assert_eq!((&status["branch"], &status["head"], &status["files"]), (&json!("main"), &json!(conflicting), &json!([])));

    // History rewritten on the remote: the same commits under other ids.
    core.git(&a, &["pull", "-q", "--ff-only"]);
    core.git(&b, &["reset", "-q", "--hard", "origin/main"]);
    let old = id(&b, "HEAD");
    core.git(&a, &["switch", "-q", "--orphan", "new"]);
    core.git(&a, &["commit", "-q", "--allow-empty", "-m", "a new root"]);
    core.git(&a, &["cherry-pick", &format!("{old}~2"), &format!("{old}~1"), &old]);
    core.git(&a, &["push", "-q", "--force", "origin", "new:main"]);
    core.git(&b, &["branch", "main-old"]);
    core.git(&b, &["config", "pull.ff", "only"]);
    core.git(&b, &["fetch", "-q"]);
    let pulled = core.ask(json!({"id": 8, "do": "pull", "repo": b})).unwrap();
    assert_eq!(pulled["diverged"], json!({"branch": "main", "upstream": "origin/main", "ahead": 3, "behind": 4, "copies": 3, "backup": "main-old-2"}));
    let text = core.ask(json!({"id": 9, "do": "reconcile", "repo": b, "how": "take"})).unwrap();
    assert!(text.as_str().unwrap().contains("main-old-2"));
    assert_eq!((id(&b, "HEAD"), id(&b, "main-old-2")), (id(&b, "origin/main"), old));
    let status = core.ask(json!({"id": 10, "do": "status", "repo": b})).unwrap();
    assert_eq!((&status["branch"], &status["ahead"], &status["behind"]), (&json!("main"), &json!(0), &json!(0)));
}

#[test]
fn errors_are_answered_and_closing_stdin_ends_it() {
    let mut core = Core::start("errors");
    assert!(core.ask(json!({"id": 1, "do": "status", "repo": "/nope"})).unwrap_err().contains("does not exist"));
    assert!(core.ask(json!({"id": 2, "do": "status", "repo": core.dir})).unwrap_err().contains("not a git repository"));
    assert!(core.ask(json!({"id": 3, "do": "explode"})).unwrap_err().contains("Bad request"));
    assert!(core.ask(json!({"id": 4, "do": "commit_files", "repo": core.dir, "commit": "--output=x"})).is_err());
    drop(core.stdin.take());
    assert!(core.child.wait().unwrap().success());
}

#[test]
fn stash_and_discard_everything_then_bring_it_back() {
    let mut core = Core::start("stash");
    let path = core.dir.join("app");
    fs::create_dir(&path).unwrap();
    let repo = path.to_str().unwrap().to_string();
    core.git(&path, &["init", "-q"]);
    fs::write(path.join("a"), "1\n").unwrap();
    core.git(&path, &["add", "a"]);
    core.git(&path, &["commit", "-qm", "base"]);
    let files = |core: &mut Core| core.ask(json!({"id": 0, "do": "status", "repo": repo})).unwrap()["files"].as_array().unwrap().len();
    let change = || {
        fs::write(path.join("a"), "2\n").unwrap();
        fs::write(path.join("new"), "untracked\n").unwrap();
    };

    assert!(core.ask(json!({"id": 1, "do": "stash", "repo": repo})).unwrap_err().contains("No local changes"));

    change();
    let stashed = core.ask(json!({"id": 2, "do": "stash", "repo": repo})).unwrap();
    assert_eq!(files(&mut core), 0);
    let log = core.ask(json!({"id": 3, "do": "log", "repo": repo, "limit": 10})).unwrap();
    assert!(log["commits"].as_array().unwrap().iter().any(|c| c["stash"] == "stash@{0}"));
    core.ask(json!({"id": 4, "do": "unstash", "repo": repo, "commit": stashed["commit"]})).unwrap();
    assert_eq!(files(&mut core), 2);
    assert_eq!(fs::read_to_string(path.join("new")).unwrap(), "untracked\n");

    // A discard leaves no stash behind, yet can be undone.
    let discarded = core.ask(json!({"id": 5, "do": "discard", "repo": repo})).unwrap();
    assert_eq!(files(&mut core), 0);
    assert!(!path.join("new").exists());
    let log = core.ask(json!({"id": 6, "do": "log", "repo": repo, "limit": 10})).unwrap();
    assert!(log["commits"].as_array().unwrap().iter().all(|c| c["stash"].is_null()));
    core.ask(json!({"id": 7, "do": "unstash", "repo": repo, "commit": discarded["commit"]})).unwrap();
    assert_eq!(fs::read_to_string(path.join("a")).unwrap(), "2\n");
    assert!(path.join("new").exists());

    // Only some files: an odd name and an untracked one go, the rest stays.
    fs::write(path.join("[id]"), "odd\n").unwrap();
    let some = json!([{"path": "[id]", "untracked": true}, {"path": "a"}]);
    core.ask(json!({"id": 8, "do": "discard", "repo": repo, "files": some})).unwrap();
    assert!(!path.join("[id]").exists());
    assert_eq!(fs::read_to_string(path.join("a")).unwrap(), "1\n");
    assert!(path.join("new").exists());
    core.ask(json!({"id": 9, "do": "stash", "repo": repo, "files": [{"path": "new", "untracked": true}]})).unwrap();
    assert_eq!(files(&mut core), 0);
}

#[test]
fn commit_menu_actions() {
    let mut core = Core::start("menu");
    let path = core.dir.join("app");
    fs::create_dir(&path).unwrap();
    let repo = path.to_str().unwrap().to_string();
    core.git(&path, &["init", "-q"]);
    let commit = |core: &Core, file: &str, text: &str| {
        fs::write(path.join(file), text).unwrap();
        core.git(&path, &["add", file]);
        core.git(&path, &["commit", "-qm", file]);
    };
    let head = |core: &mut Core| core.ask(json!({"id": 0, "do": "status", "repo": repo})).unwrap()["head"].as_str().unwrap().to_string();
    commit(&core, "a", "1\n");
    let base = head(&mut core);
    commit(&core, "b", "1\n");
    let second = head(&mut core);

    core.ask(json!({"id": 1, "do": "create_tag", "repo": repo, "name": "v1", "commit": base, "message": "first"})).unwrap();
    core.ask(json!({"id": 2, "do": "create_branch", "repo": repo, "name": "side", "commit": base, "switch": true})).unwrap();
    assert!(core.ask(json!({"id": 3, "do": "create_branch", "repo": repo, "name": "-x", "commit": base, "switch": false})).is_err());

    // Cherry-pick the second commit onto side, then revert it.
    core.ask(json!({"id": 4, "do": "cherry_pick", "repo": repo, "commit": second})).unwrap();
    assert!(path.join("b").exists());
    let picked = head(&mut core);
    core.ask(json!({"id": 5, "do": "revert", "repo": repo, "commit": picked})).unwrap();
    assert!(!path.join("b").exists());

    // A conflicting cherry-pick can be aborted.
    commit(&core, "a", "side\n");
    core.git(&path, &["switch", "-q", "main"]);
    commit(&core, "a", "main\n");
    let main = head(&mut core);
    core.git(&path, &["switch", "-q", "side"]);
    assert!(core.ask(json!({"id": 6, "do": "cherry_pick", "repo": repo, "commit": main})).is_err());
    assert_eq!(core.ask(json!({"id": 7, "do": "status", "repo": repo})).unwrap()["merging"], json!(true));
    core.ask(json!({"id": 8, "do": "abort", "repo": repo})).unwrap();
    assert_eq!(core.ask(json!({"id": 9, "do": "status", "repo": repo})).unwrap()["merging"], json!(false));

    // A new message for the last commit leaves staged changes out; undo is a soft reset back.
    fs::write(path.join("staged"), "x\n").unwrap();
    core.git(&path, &["add", "staged"]);
    let before = head(&mut core);
    core.ask(json!({"id": 30, "do": "reword", "repo": repo, "message": "better words"})).unwrap();
    assert_eq!(core.git(&path, &["log", "-1", "--format=%s"]).trim(), "better words");
    assert_eq!(core.git(&path, &["show", "--name-only", "--format=", "HEAD"]).trim(), "a");
    assert!(core.ask(json!({"id": 31, "do": "reword", "repo": repo, "message": " "})).is_err());
    core.ask(json!({"id": 32, "do": "reset", "repo": repo, "commit": before, "mode": "soft"})).unwrap();
    assert_eq!(head(&mut core), before);
    core.git(&path, &["reset", "-q", "staged"]);
    fs::remove_file(path.join("staged")).unwrap();

    core.ask(json!({"id": 10, "do": "reset", "repo": repo, "commit": base, "mode": "hard"})).unwrap();
    assert_eq!(head(&mut core), base);
    core.ask(json!({"id": 11, "do": "detach", "repo": repo, "commit": second})).unwrap();
    assert_eq!(core.ask(json!({"id": 12, "do": "status", "repo": repo})).unwrap()["branch"], Value::Null);

    // A dropped stash comes back.
    fs::write(path.join("a"), "stash\n").unwrap();
    let stashed = core.ask(json!({"id": 13, "do": "stash", "repo": repo})).unwrap()["commit"].clone();
    core.ask(json!({"id": 14, "do": "drop_stash", "repo": repo, "commit": stashed})).unwrap();
    assert!(core.ask(json!({"id": 15, "do": "apply_stash", "repo": repo, "commit": stashed})).unwrap_err().contains("gone"));
    core.ask(json!({"id": 16, "do": "restore_stash", "repo": repo, "commit": stashed, "message": "back"})).unwrap();
    core.ask(json!({"id": 17, "do": "apply_stash", "repo": repo, "commit": stashed})).unwrap();
    assert_eq!(fs::read_to_string(path.join("a")).unwrap(), "stash\n");
}
