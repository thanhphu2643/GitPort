//! Talks to the real binary about real repos.

use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

struct Core {
    child: Child,
    stdin: ChildStdin,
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
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        let mut ready = String::new();
        stdout.read_line(&mut ready).unwrap();
        assert_eq!(ready, "GITPORT-READY\n");
        Self { child, stdin, stdout, dir }
    }

    fn ask(&mut self, request: Value) -> Result<Value, String> {
        writeln!(self.stdin, "{request}").unwrap();
        let mut line = String::new();
        self.stdout.read_line(&mut line).unwrap();
        let mut reply: Value = serde_json::from_str(&line).unwrap();
        match reply.get("err") {
            Some(e) => Err(e.as_str().unwrap().to_string()),
            None => Ok(reply["ok"].take()),
        }
    }

    fn git(&self, repo: &Path, args: &[&str]) {
        let ok = Command::new("git").current_dir(repo).args(args).env("GIT_CONFIG_GLOBAL", self.dir.join("gitconfig")).output().unwrap();
        assert!(ok.status.success(), "{args:?}: {}", String::from_utf8_lossy(&ok.stderr));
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
fn errors_are_answered_and_closing_stdin_ends_it() {
    let mut core = Core::start("errors");
    assert!(core.ask(json!({"id": 1, "do": "status", "repo": "/nope"})).unwrap_err().contains("does not exist"));
    assert!(core.ask(json!({"id": 2, "do": "status", "repo": core.dir})).unwrap_err().contains("not a git repository"));
    assert!(core.ask(json!({"id": 3, "do": "explode"})).unwrap_err().contains("Bad request"));
    assert!(core.ask(json!({"id": 4, "do": "commit_files", "repo": core.dir, "commit": "--output=x"})).is_err());
    let (reader, writer) = std::io::pipe().unwrap();
    drop(reader);
    drop(std::mem::replace(&mut core.stdin, writer_as_stdin(writer)));
    assert!(core.child.wait().unwrap().success());
}

fn writer_as_stdin(writer: std::io::PipeWriter) -> ChildStdin {
    ChildStdin::from(std::os::fd::OwnedFd::from(writer))
}
