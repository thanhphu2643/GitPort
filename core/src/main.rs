//! gitport-core runs next to the repos, on this computer or on a server, and answers requests.
//!
//! Protocol: one JSON object per line. `{"id":1,"do":"status","repo":"/path"}` on stdin is
//! answered by `{"id":1,"ok":…}` or `{"id":1,"err":"…"}` on stdout, in any order. The core
//! exits when stdin closes, so it never outlives the app or the ssh session.

mod actions;
mod branches;
mod diff;
mod git;
mod log;
mod pull;
mod repos;
mod status;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{BufRead, Write};
use std::thread;

#[derive(Deserialize)]
struct Envelope {
    id: u64,
    #[serde(flatten)]
    request: Request,
}

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
enum Request {
    FindRepos { root: String },
    Status { repo: String },
    Log { repo: String, limit: u32 },
    Branches { repo: String },
    CommitFiles { repo: String, commit: String },
    CommitDiff { repo: String, commit: String, file: diff::File },
    WorkingDiff { repo: String, file: diff::File },
    FindFiles { repo: String, text: String, limit: u32 },
    Commit { repo: String, message: String, files: Vec<diff::File> },
    Switch { repo: String, branch: String, create: bool },
    DeleteBranches { repo: String, branches: Vec<branches::Tip> },
    RestoreBranches { repo: String, branches: Vec<branches::Tip> },
    Pull { repo: String },
    /// After a pull that could not go on.
    Reconcile { repo: String, how: pull::Reconcile },
    Push { repo: String },
    Fetch { repo: String },
    /// These two answer with the path of the new repo.
    Clone { url: String, folder: String },
    Create { path: String },
}

#[derive(Serialize)]
struct Reply {
    id: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    ok: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    err: Option<String>,
}

type Answer = Result<Value, String>;

fn json(value: impl Serialize) -> Answer {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

fn answer(request: Request) -> Answer {
    match request {
        Request::FindRepos { root } => json(repos::find(&root)?),
        Request::Status { repo } => json(status::load(&repo)?),
        Request::Log { repo, limit } => json(log::load(&repo, limit)?),
        Request::Branches { repo } => json(branches::load(&repo)?),
        Request::CommitFiles { repo, commit } => json(diff::commit_files(&repo, &commit)?),
        Request::CommitDiff { repo, commit, file } => json(diff::commit_diff(&repo, &commit, &file)?),
        Request::WorkingDiff { repo, file } => json(diff::working_diff(&repo, &file)?),
        Request::FindFiles { repo, text, limit } => json(log::find_files(&repo, &text, limit)?),
        Request::Commit { repo, message, files } => json(actions::commit(&repo, &message, &files)?),
        Request::Switch { repo, branch, create } => json(actions::switch(&repo, &branch, create)?),
        Request::DeleteBranches { repo, branches } => json(branches::delete(&repo, &branches)?),
        Request::RestoreBranches { repo, branches } => json(branches::restore(&repo, &branches)?),
        Request::Pull { repo } => json(pull::pull(&repo)?),
        Request::Reconcile { repo, how } => json(pull::reconcile(&repo, how)?),
        Request::Push { repo } => json(actions::push(&repo)?),
        Request::Fetch { repo } => json(actions::fetch(&repo)?),
        Request::Clone { url, folder } => json(repos::clone(&url, &folder)?),
        Request::Create { path } => json(repos::create(&path)?),
    }
}

fn send(line: &str) {
    let mut out = std::io::stdout().lock();
    // If nobody listens any more, stdin closes too and ends the process.
    let _ = writeln!(out, "{line}").and_then(|_| out.flush());
}

fn main() {
    git::prepare_environment();
    send("GITPORT-READY");

    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        match serde_json::from_str::<Envelope>(&line) {
            Ok(Envelope { id, request }) => {
                thread::spawn(move || {
                    let (ok, err) = match answer(request) {
                        Ok(value) => (Some(value), None),
                        Err(message) => (None, Some(message)),
                    };
                    let reply = Reply { id, ok, err };
                    send(&serde_json::to_string(&reply).expect("a reply is valid JSON"));
                });
            }
            Err(e) => {
                // Answer if there is at least an id, or the caller would wait for ever.
                let id = serde_json::from_str::<Value>(&line).ok().and_then(|v| v["id"].as_u64());
                if let Some(id) = id {
                    let reply = Reply { id, ok: None, err: Some(format!("Bad request: {e}")) };
                    send(&serde_json::to_string(&reply).expect("a reply is valid JSON"));
                }
            }
        }
    }
}
