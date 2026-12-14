//! Starts gitport-core on this computer or on a server.
//!
//! A server needs nothing but ssh and git. Everything happens in one ssh session, so a
//! password is asked once and it works with any ssh client, also the one in Windows: a
//! small script says what the server is, stores the core in ~/.cache/gitport if this
//! version is not there yet, and then becomes the core. No port or socket is opened on
//! the server, and the core exits when the session or the app ends.

use crate::client::Client;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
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
    /// The core itself, or the ssh that leads to it.
    process: Mutex<Process>,
}

impl Connection {
    pub fn is_alive(&self) -> bool {
        matches!(self.process.lock().unwrap().0.try_wait(), Ok(None))
    }

    pub fn ask(&self, request: Map<String, Value>) -> Result<String, String> {
        self.client.ask(request)
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        // The core exits by itself when its stdin closes; then the process is stopped.
        self.client.close();
    }
}

/// Stops when dropped, also when connecting fails half way.
struct Process(Child);

impl Drop for Process {
    fn drop(&mut self) {
        stop(&mut self.0);
    }
}

/// Gives the process a moment to exit by itself.
fn stop(process: &mut Child) {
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

struct Started {
    process: Process,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    stderr: Arc<Mutex<String>>,
}

fn start(command: &mut Command) -> Result<Started, ConnectError> {
    let program = command.get_program().to_string_lossy().into_owned();
    let mut child = quiet(command)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| ConnectError::fatal(format!("Cannot run {program}: {e}")))?;
    let stderr = collect(child.stderr.take().unwrap());
    let (stdin, stdout) = (child.stdin.take().unwrap(), child.stdout.take().unwrap());
    Ok(Started { process: Process(child), stdin, stdout: BufReader::new(stdout), stderr })
}

/// Keeps Windows from opening a console window for a command.
pub fn quiet(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(command, 0x0800_0000);
    command
}

/// What the process said on stderr, once it had a moment to finish saying it.
fn reason(stderr: &Mutex<String>) -> String {
    thread::sleep(Duration::from_millis(50));
    stderr.lock().unwrap().clone()
}

/// The core for this computer, relative to the resources.
pub const LOCAL_CORE: &str = if cfg!(windows) {
    "windows/gitport-core.exe"
} else if cfg!(target_os = "macos") {
    "core/darwin-arm64"
} else if cfg!(target_arch = "aarch64") {
    "core/linux-aarch64"
} else {
    "core/linux-x86_64"
};

pub fn open_local(resources: &Path) -> Result<Connection, ConnectError> {
    let Started { process, stdin, stdout, stderr } = start(&mut Command::new(resources.join(LOCAL_CORE)))?;
    let client = Client::start(stdin, stdout, Duration::from_secs(30))
        .ok_or_else(|| ConnectError::retry(format!("The git core did not start. {}", tidy_error(&reason(&stderr)))))?;
    let home = std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default();
    Ok(Connection { home, client, process: Mutex::new(process) })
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

/// Runs on the server, in any POSIX sh. It must not contain a single quote.
/// After GP-END it reads the wanted core's name and size, and the core itself if missing.
const SCRIPT: &str = r#"
echo "GP-OS=$(uname -s) $(uname -m)"
echo "GP-HOME=$HOME"
command -v git >/dev/null 2>&1 && echo GP-GIT=1
echo GP-END
read -r name size || exit 1
umask 077
d="$HOME/.cache/gitport"
mkdir -p "$d" && chmod 700 "$d" || exit 1
if [ -x "$d/$name" ]; then
  echo GP-HAVE
else
  echo GP-SEND
  t="$d/upload.$$"
  trap "rm -f \"$t\"" EXIT
  head -c "$size" > "$t" && [ "$(wc -c < "$t")" -eq "$size" ] && chmod 700 "$t" || exit 1
  rm -f "$d"/core-*
  mv "$t" "$d/$name" || exit 1
  trap - EXIT
fi
exec "$d/$name"
"#;

fn ssh_command(target: &Target, interactive: bool) -> Result<Command, ConnectError> {
    let mut command = Command::new("ssh");
    command.args(["-T", "-C"]);
    for option in [
        "RemoteCommand=none",
        "PermitLocalCommand=no",
        "ControlMaster=no",
        "ControlPath=none",
        "ClearAllForwardings=yes",
        "ConnectTimeout=10",
        "ServerAliveInterval=10",
        "ServerAliveCountMax=3",
        if interactive { "BatchMode=no" } else { "BatchMode=yes" },
    ] {
        command.args(["-o", option]);
    }
    if let Some(port) = target.port {
        command.arg("-p").arg(port.to_string());
    }
    // The login shell may be fish or csh, so hand the script to sh.
    command.arg("--").arg(&target.dest).arg(format!("sh -c '{}'", SCRIPT.trim()));
    if interactive {
        command
            .env("SSH_ASKPASS", std::env::current_exe()?)
            .env("SSH_ASKPASS_REQUIRE", "force")
            .env("GITPORT_ASKPASS", "1");
        // ssh before 8.4, as in Windows 10, only asks this way when DISPLAY is set.
        if std::env::var_os("DISPLAY").is_none() {
            command.env("DISPLAY", ":0");
        }
    }
    Ok(command)
}

/// Runs work that may block on a process. The work ends when the process is stopped.
fn within<T: Send + 'static>(limit: Duration, work: impl FnOnce() -> T + Send + 'static) -> Result<T, ConnectError> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || tx.send(work()));
    rx.recv_timeout(limit).map_err(|_| ConnectError::retry("Timed out while connecting"))
}

/// Reads up to a line that ends with one of these. Returns everything before it, and the line.
fn read_until(reader: &mut impl BufRead, ends: &[&str]) -> Option<(String, String)> {
    let mut before = String::new();
    loop {
        let mut line = Vec::new();
        if reader.read_until(b'\n', &mut line).ok()? == 0 {
            return None;
        }
        let line = String::from_utf8_lossy(&line).trim_end().to_string();
        if ends.iter().any(|end| line.ends_with(end)) {
            return Some((before, line));
        }
        before.push_str(&line);
        before.push('\n');
    }
}

pub fn open_ssh(resources: &Path, target: &Target, interactive: bool) -> Result<Connection, ConnectError> {
    let Started { process, mut stdin, mut stdout, stderr } = start(&mut ssh_command(target, interactive)?)?;

    // Logging in may wait for somebody to type a password.
    let limit = Duration::from_secs(if interactive { 180 } else { 30 });
    let (greeting, mut stdout) = within(limit, move || (read_until(&mut stdout, &["GP-END"]), stdout))?;
    let Some((greeting, _)) = greeting else {
        let text = reason(&stderr);
        let needs_user = ["Permission denied", "Host key verification failed", "Could not resolve", "Bad ", "Too many authentication"]
            .iter()
            .any(|m| text.contains(m));
        return Err(ConnectError { message: tidy_error(&text), needs_user });
    };
    let info = parse_probe(&greeting)?;

    let core = fs::read(resources.join("core").join(info.core_file))
        .map_err(|e| ConnectError::fatal(format!("Cannot read the bundled core: {e}")))?;
    let hash = Sha256::digest(&core).iter().take(8).map(|b| format!("{b:02x}")).collect::<String>();
    let sent = within(Duration::from_secs(120), move || -> Option<_> {
        writeln!(stdin, "core-{hash} {}", core.len()).ok()?;
        let (_, reply) = read_until(&mut stdout, &["GP-HAVE", "GP-SEND"])?;
        if reply.ends_with("GP-SEND") {
            stdin.write_all(&core).ok()?;
        }
        Some((stdin, stdout))
    })?;
    let client = sent.and_then(|(stdin, stdout)| Client::start(stdin, stdout, Duration::from_secs(60)));
    let client = client.ok_or_else(|| {
        ConnectError::retry(format!("Could not start the git core on the server. {}", tidy_error(&reason(&stderr))))
    })?;
    Ok(Connection { home: info.home, client, process: Mutex::new(process) })
}

struct ServerInfo {
    home: String,
    core_file: &'static str,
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn resources() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("resources")
    }

    #[test]
    fn script_survives_quoting() {
        assert!(!SCRIPT.contains('\''));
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
        let connection = open_local(&resources()).unwrap();
        check(&connection, Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_str().unwrap());
    }

    /// Run with scripts/test-ssh.sh, which starts a throwaway sshd in Docker.
    #[test]
    #[ignore]
    fn ssh_core() {
        let target = Target::parse(&std::env::var("GITPORT_TEST_SSH").unwrap()).unwrap();
        for round in 0..2 {
            let start = Instant::now();
            let connection = open_ssh(&resources(), &target, false).map_err(|e| e.message).unwrap();
            println!("round {round}: connected in {:?}", start.elapsed());
            check(&connection, &connection.home);
            let start = Instant::now();
            drop(connection);
            println!("closed in {:?}", start.elapsed());
        }
    }
}
