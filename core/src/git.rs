//! Runs git.

use std::io::Read;
use std::process::{Command, Output, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use std::{env, thread};

static LOGIN_PATH: OnceLock<Option<String>> = OnceLock::new();

/// A command that only reads.
fn command(repo: &str) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(repo)
        .stdin(Stdio::null())
        .env("GIT_TERMINAL_PROMPT", "0")
        // `[id].tsx` is a file name here, never a pattern.
        .env("GIT_LITERAL_PATHSPECS", "1")
        // English messages, without touching the encoding that hooks see.
        .env("LANGUAGE", "en")
        .env("LC_MESSAGES", "C")
        // Reading must not take index.lock while somebody else is committing.
        .env("GIT_OPTIONAL_LOCKS", "0");
    command
}

fn start(mut command: Command, repo: &str) -> Result<Output, String> {
    command.output().map_err(|e| {
        if std::path::Path::new(repo).is_dir() {
            format!("Cannot run git: {e}")
        } else {
            format!("{repo} does not exist")
        }
    })
}

fn complaint(out: &Output) -> String {
    let text = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if text.is_empty() { format!("git failed ({})", out.status) } else { text }
}

/// Runs a reading command and returns its output, or what git complained about.
pub fn read(repo: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    read_allowing(repo, args, 0)
}

/// Like `read`, for commands where `extra` is also a good exit status.
pub fn read_allowing(repo: &str, args: &[&str], extra: i32) -> Result<Vec<u8>, String> {
    let mut command = command(repo);
    command.args(args);
    let out = start(command, repo)?;
    if out.status.success() || out.status.code() == Some(extra) {
        Ok(out.stdout)
    } else {
        Err(complaint(&out))
    }
}

pub fn read_text(repo: &str, args: &[&str]) -> Result<String, String> {
    Ok(String::from_utf8_lossy(&read(repo, args)?).into_owned())
}

/// The commit a name stands for, if there is one.
pub fn resolve(repo: &str, name: &str) -> Option<String> {
    let spec = format!("{name}^{{commit}}");
    let id = read_text(repo, &["rev-parse", "--verify", "--quiet", "--end-of-options", &spec]).ok()?;
    Some(id.trim().to_string()).filter(|id| is_id(id))
}

pub fn is_id(text: &str) -> bool {
    text.len() >= 40 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Runs a command that changes something. Returns everything git printed.
pub fn act(repo: &str, args: &[&str]) -> Result<String, String> {
    let mut command = command(repo);
    command.args(args).env_remove("GIT_OPTIONAL_LOCKS").env("GIT_EDITOR", "true");
    // With literal pathspecs, `stash --include-untracked` stashes untracked files but leaves them
    // on disk. Stash is never given paths here.
    if args.first() == Some(&"stash") {
        command.env_remove("GIT_LITERAL_PATHSPECS");
    }
    // Hooks and credential helpers expect the PATH of a terminal.
    if let Some(path) = LOGIN_PATH.get_or_init(login_path) {
        command.env("PATH", path);
    }
    let out = start(command, repo)?;
    let text = [&out.stdout, &out.stderr].map(|b| String::from_utf8_lossy(b).trim().to_string());
    let text = text.iter().filter(|t| !t.is_empty()).cloned().collect::<Vec<_>>().join("\n");
    if out.status.success() {
        Ok(text)
    } else if text.is_empty() {
        Err(complaint(&out))
    } else {
        Err(text)
    }
}

/// Finds the login PATH early, so that the first commit or push does not wait for it.
pub fn prepare_environment() {
    thread::spawn(|| LOGIN_PATH.get_or_init(login_path));
}

/// Apps from the Dock and ssh commands get a bare PATH. Ask the user's shell for the real one.
fn login_path() -> Option<String> {
    if cfg!(windows) {
        return None;
    }
    let shell = env::var("SHELL").ok()?;
    let mut child = Command::new(shell)
        .args(["-l", "-i", "-c", "env"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = thread::spawn(move || {
        let mut text = Vec::new();
        let _ = stdout.read_to_end(&mut text);
        String::from_utf8_lossy(&text).into_owned()
    });
    let deadline = Instant::now() + Duration::from_secs(5);
    while !reader.is_finished() {
        if Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        thread::sleep(Duration::from_millis(20));
    }
    let _ = child.wait();
    let text = reader.join().ok()?;
    text.lines().rev().find_map(|l| l.strip_prefix("PATH=")).filter(|p| !p.is_empty()).map(String::from)
}
