//! Starts gitport-core on this Mac or on a server.
//!
//! A server needs nothing but ssh and git. One ssh master connection is opened per
//! server; over it we copy the core (once per version) to ~/.cache/gitport and run it,
//! talking through its stdin and stdout. No port or socket is opened on the server, and
//! the core exits when the connection or the app ends.

use crate::client::Client;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug)]
pub struct ConnectError {
    pub message: String,
    /// Trying again without the user is pointless, such as a missing password.
    pub needs_user: bool,
}

impl ConnectError {
    fn fatal(message: impl Into<String>) -> Self {
        Self { message: message.into(), needs_user: true }
    }
    fn retry(message: impl Into<String>) -> Self {
        Self { message: message.into(), needs_user: false }
    }
}

impl From<std::io::Error> for ConnectError {
    fn from(e: std::io::Error) -> Self {
        Self::retry(e.to_string())
    }
}

pub struct Connection {
    pub home: String,
    client: Client,
    /// For ssh's control socket.
    dir: PathBuf,
    processes: Mutex<Vec<Child>>,
}

impl Connection {
    pub fn is_alive(&self) -> bool {
        let mut processes = self.processes.lock().unwrap();
        processes.iter_mut().all(|p| matches!(p.try_wait(), Ok(None)))
    }

    pub fn ask(&self, request: Map<String, Value>) -> Result<String, String> {
        self.client.ask(request)
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.client.close();
        for process in self.processes.lock().unwrap().iter_mut().rev() {
            stop(process);
        }
        let _ = fs::remove_dir_all(&self.dir);
    }
}

/// Closes stdin first, which lets the core (local or remote) exit by itself.
fn stop(process: &mut Child) {
    drop(process.stdin.take());
    let deadline = Instant::now() + Duration::from_millis(500);
    while Instant::now() < deadline {
        if !matches!(process.try_wait(), Ok(None)) {
            return;
        }
        thread::sleep(Duration::from_millis(20));
    }
    let _ = process.kill();
    let _ = process.wait();
}

/// Stops the processes again if connecting fails half way.
struct Starting {
    dir: PathBuf,
    processes: Vec<Child>,
}

impl Starting {
    /// A private directory with a short path: unix socket paths are limited to 104 bytes.
    fn new() -> Result<Self, ConnectError> {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gitport-{}-{id}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::DirBuilder::new().mode(0o700).create(&dir)?;
        Ok(Self { dir, processes: Vec::new() })
    }

    fn finish(mut self, home: String, client: Client) -> Connection {
        Connection {
            home,
            client,
            dir: std::mem::take(&mut self.dir),
            processes: Mutex::new(std::mem::take(&mut self.processes)),
        }
    }

    /// Runs a core and waits until it answers.
    fn start_core(&mut self, mut command: Command) -> Result<Client, ConnectError> {
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
        let stderr = collect(child.stderr.take().unwrap());
        let (stdin, stdout) = (child.stdin.take().unwrap(), child.stdout.take().unwrap());
        self.processes.push(child);
        Client::start(stdin, stdout, Duration::from_secs(30)).ok_or_else(|| {
            thread::sleep(Duration::from_millis(50));
            let reason = tidy_error(&stderr.lock().unwrap());
            ConnectError::retry(format!("The git core did not start. {reason}"))
        })
    }
}

impl Drop for Starting {
    fn drop(&mut self) {
        for process in self.processes.iter_mut().rev() {
            stop(process);
        }
        if !self.dir.as_os_str().is_empty() {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
}

pub fn open_local(cores: &Path) -> Result<Connection, ConnectError> {
    let mut starting = Starting::new()?;
    let client = starting.start_core(Command::new(cores.join("darwin-arm64")))?;
    Ok(starting.finish(std::env::var("HOME").unwrap_or_default(), client))
}

#[derive(Debug, Clone, PartialEq)]
pub struct Target {
    pub dest: String,
    pub port: Option<u16>,
}

impl Target {
    /// Accepts what people type after `ssh`: a Host alias, `host`, `user@host`, plus `:port`.
    pub fn parse(text: &str) -> Result<Self, String> {
        let text = text.trim();
        let text = text.strip_prefix("ssh ").unwrap_or(text).trim();
        let (dest, port) = match text.rsplit_once(':') {
            // More than one colon is an IPv6 address.
            Some((d, p)) if !d.contains(':') => {
                (d, Some(p.parse().map_err(|_| format!("\"{p}\" is not a port number"))?))
            }
            _ => (text, None),
        };
        let allowed = |c: char| c.is_ascii_alphanumeric() || "._-@:%+\\".contains(c);
        if dest.is_empty() || dest.starts_with('-') || !dest.chars().all(allowed) {
            return Err("Enter a server as user@host, or a name from ~/.ssh/config".into());
        }
        Ok(Self { dest: dest.to_string(), port })
    }
}

struct Ssh<'a> {
    target: &'a Target,
    control: PathBuf,
}

impl Ssh<'_> {
    fn command(&self, options: &[&str], remote: Option<&str>) -> Command {
        let mut command = Command::new("ssh");
        command.arg("-T").arg("-S").arg(&self.control);
        command.args(["-o", "RemoteCommand=none", "-o", "PermitLocalCommand=no"]);
        command.args(options);
        if let Some(port) = self.target.port {
            command.arg("-p").arg(port.to_string());
        }
        command.arg("--").arg(&self.target.dest);
        if let Some(script) = remote {
            // The login shell may be fish or csh, so hand the script to sh.
            assert!(!script.contains('\''));
            command.arg(format!("sh -c '{script}'"));
        }
        command
    }

    fn run(&self, script: &str, input: &[u8]) -> Result<String, ConnectError> {
        let mut child = self
            .command(&["-o", "ControlMaster=no", "-o", "BatchMode=yes"], Some(script))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let mut stdin = child.stdin.take().unwrap();
        let input = input.to_vec();
        let writer = thread::spawn(move || stdin.write_all(&input));
        let out = child.wait_with_output()?;
        let _ = writer.join();
        if !out.status.success() {
            return Err(ConnectError::retry(tidy_error(&String::from_utf8_lossy(&out.stderr))));
        }
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }
}

pub fn open_ssh(cores: &Path, target: &Target, interactive: bool) -> Result<Connection, ConnectError> {
    let mut starting = Starting::new()?;
    let ssh = Ssh { target, control: starting.dir.join("ctl") };

    start_master(&ssh, interactive, &mut starting)?;

    let info = probe(&ssh)?;
    let core = fs::read(cores.join(info.core_file))
        .map_err(|e| ConnectError::fatal(format!("Cannot read the bundled core: {e}")))?;
    let hash = Sha256::digest(&core).iter().take(8).map(|b| format!("{b:02x}")).collect::<String>();
    let name = format!("core-{hash}");
    install(&ssh, &name, &core)?;

    let command = ssh.command(
        &["-o", "ControlMaster=no", "-o", "BatchMode=yes"],
        Some(&format!("exec \"$HOME/.cache/gitport/{name}\"")),
    );
    let client = starting.start_core(command)?;
    Ok(starting.finish(info.home, client))
}

fn start_master(ssh: &Ssh, interactive: bool, starting: &mut Starting) -> Result<(), ConnectError> {
    let mut command = ssh.command(
        &[
            "-M", "-C",
            "-o", "ControlPersist=no",
            "-o", "ClearAllForwardings=yes",
            "-o", "ConnectTimeout=10",
            "-o", "ServerAliveInterval=10",
            "-o", "ServerAliveCountMax=3",
            "-o", if interactive { "BatchMode=no" } else { "BatchMode=yes" },
        ],
        // Not -N: this ends when our end of stdin closes, even if the app crashes.
        Some("cat >/dev/null"),
    );
    if interactive {
        command
            .env("SSH_ASKPASS", std::env::current_exe()?)
            .env("SSH_ASKPASS_REQUIRE", "force")
            .env("GITPORT_ASKPASS", "1");
    }
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn()?;
    let stderr = collect(child.stderr.take().unwrap());
    starting.processes.push(child);
    let master = starting.processes.last_mut().unwrap();

    let deadline = Instant::now() + Duration::from_secs(if interactive { 180 } else { 30 });
    // ssh creates the control socket once it has logged in.
    while !ssh.control.exists() {
        if master.try_wait()?.is_some() {
            thread::sleep(Duration::from_millis(50));
            let text = stderr.lock().unwrap().clone();
            let needs_user = ["Permission denied", "Host key verification failed", "Could not resolve", "Bad ", "Too many authentication"]
                .iter()
                .any(|m| text.contains(m));
            return Err(ConnectError { message: tidy_error(&text), needs_user });
        }
        if Instant::now() > deadline {
            return Err(ConnectError::retry("Timed out while connecting"));
        }
        thread::sleep(Duration::from_millis(25));
    }
    Ok(())
}

struct ServerInfo {
    home: String,
    core_file: &'static str,
}

fn probe(ssh: &Ssh) -> Result<ServerInfo, ConnectError> {
    let out = ssh.run(
        "echo \"GP-OS=$(uname -s) $(uname -m)\"; echo \"GP-HOME=$HOME\"; \
         command -v git >/dev/null 2>&1 && echo GP-GIT=1; true",
        b"",
    )?;
    parse_probe(&out)
}

fn parse_probe(out: &str) -> Result<ServerInfo, ConnectError> {
    // A login banner or a noisy shell profile may surround our lines.
    let get = |key: &str| out.lines().find_map(|l| l.strip_prefix(key)).map(str::trim);
    let os = get("GP-OS=").ok_or_else(|| ConnectError::fatal("The server did not answer as expected"))?;
    let core_file = match os {
        "Linux x86_64" => "linux-x86_64",
        "Linux aarch64" | "Linux arm64" => "linux-aarch64",
        "Darwin arm64" => "darwin-arm64",
        other => return Err(ConnectError::fatal(format!("{other} servers are not supported"))),
    };
    if get("GP-GIT=").is_none() {
        return Err(ConnectError::fatal("git is not installed on the server"));
    }
    let home = get("GP-HOME=").filter(|h| h.starts_with('/'));
    let home = home.ok_or_else(|| ConnectError::fatal("The server account has no home directory"))?;
    Ok(ServerInfo { home: home.trim_end_matches('/').to_string(), core_file })
}

/// Copies the core to the server unless this exact build is already there.
fn install(ssh: &Ssh, name: &str, core: &[u8]) -> Result<(), ConnectError> {
    let dir = "d=\"$HOME/.cache/gitport\"; umask 077";
    let have = ssh.run(
        &format!("{dir}; mkdir -p \"$d\" && chmod 700 \"$d\" && [ -x \"$d/{name}\" ] && echo GP-HAVE; [ -d \"$d\" ]"),
        b"",
    )?;
    if have.contains("GP-HAVE") {
        return Ok(());
    }
    // Move it into place only when complete, so a dropped connection leaves no broken core.
    ssh.run(
        &format!(
            "{dir}; t=\"$d/upload.$$\"; cat > \"$t\" && [ \"$(wc -c < \"$t\")\" -eq {} ] \
             && chmod 700 \"$t\" && rm -f \"$d\"/core-* && mv \"$t\" \"$d/{name}\" || {{ rm -f \"$t\"; exit 1; }}",
            core.len()
        ),
        core,
    )
    .map_err(|e| ConnectError { message: format!("Could not copy the git core to the server. {}", e.message), ..e })?;
    Ok(())
}

/// Drains a pipe in the background, keeping the last few kilobytes.
fn collect(mut pipe: impl Read + Send + 'static) -> Arc<Mutex<String>> {
    let text = Arc::new(Mutex::new(String::new()));
    let shared = text.clone();
    thread::spawn(move || {
        let mut buffer = [0u8; 4096];
        while let Ok(n) = pipe.read(&mut buffer) {
            if n == 0 {
                break;
            }
            let mut text = shared.lock().unwrap();
            if text.len() > 16_384 {
                text.clear();
            }
            text.push_str(&String::from_utf8_lossy(&buffer[..n]));
        }
    });
    text
}

/// ssh puts banners and notices before the line that matters.
fn tidy_error(stderr: &str) -> String {
    let line = stderr
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("Warning:") && !l.starts_with("debug"))
        .next_back();
    line.unwrap_or("The connection closed").trim_start_matches("ssh: ").to_string()
}

pub fn make_executable(path: &Path) {
    if let Ok(meta) = fs::metadata(path) {
        if meta.permissions().mode() & 0o100 == 0 {
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o755));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cores() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/core")
    }

    #[test]
    fn parses_targets() {
        let t = |s| Target::parse(s).unwrap();
        assert_eq!(t("user@10.0.0.2"), Target { dest: "user@10.0.0.2".into(), port: None });
        assert_eq!(t(" ssh me@box:2222 "), Target { dest: "me@box".into(), port: Some(2222) });
        assert_eq!(t("me@fe80::1").port, None);
        for bad in ["", "-oProxyCommand=x", "a b", "host;rm", "host:abc"] {
            assert!(Target::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn reads_probe_between_noise() {
        let info = parse_probe("Welcome!\nGP-OS=Linux x86_64\nGP-HOME=/home/me\nGP-GIT=1\n").ok().unwrap();
        assert_eq!((info.home.as_str(), info.core_file), ("/home/me", "linux-x86_64"));
        assert!(parse_probe("GP-OS=Linux x86_64\nGP-HOME=/home/me\n").is_err());
        assert!(parse_probe("GP-OS=Linux riscv64\nGP-HOME=/h\nGP-GIT=1\n").is_err());
    }

    fn ask(connection: &Connection, request: Value) -> Result<Value, String> {
        let Value::Object(request) = request else { unreachable!() };
        connection.ask(request).map(|text| serde_json::from_str(&text).unwrap())
    }

    fn check(connection: &Connection, root: &str) {
        let repos = ask(connection, json!({"do": "find_repos", "root": root})).unwrap();
        let repo = repos[0].as_str().expect("a repo");
        // Answers may come in any order and must reach whoever asked.
        thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    let status = ask(connection, json!({"do": "status", "repo": repo})).unwrap();
                    assert!(status["files"].is_array());
                });
                scope.spawn(|| assert!(ask(connection, json!({"do": "status", "repo": "/nope"})).is_err()));
            }
        });
        assert!(connection.is_alive());
    }

    #[test]
    fn local_core() {
        let connection = open_local(&cores()).unwrap();
        check(&connection, Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_str().unwrap());
        let dir = connection.dir.clone();
        drop(connection);
        assert!(!dir.exists());
    }

    /// Run with scripts/test-ssh.sh, which starts a throwaway sshd in Docker.
    #[test]
    #[ignore]
    fn ssh_core() {
        let target = Target::parse(&std::env::var("GITPORT_TEST_SSH").unwrap()).unwrap();
        for round in 0..2 {
            let start = Instant::now();
            let connection = open_ssh(&cores(), &target, false).map_err(|e| e.message).unwrap();
            println!("round {round}: connected in {:?}", start.elapsed());
            check(&connection, &connection.home);
            let start = Instant::now();
            drop(connection);
            println!("closed in {:?}", start.elapsed());
        }
    }
}
