//! Talks to gitport-core, which runs on this Mac or at the other end of ssh, over its
//! stdin and stdout. See core/src/main.rs for the protocol.

use serde::Deserialize;
use serde_json::value::RawValue;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{ChildStdin, ChildStdout};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

const READY: &[u8] = b"GITPORT-READY";
const LOST: &str = "The connection was lost";

#[derive(Deserialize)]
struct Reply {
    id: u64,
    ok: Option<Box<RawValue>>,
    err: Option<String>,
}

type Answer = Result<String, String>;
/// Who waits for which answer. None once the core is gone.
type Waiting = Arc<Mutex<Option<HashMap<u64, mpsc::Sender<Answer>>>>>;

pub struct Client {
    stdin: Mutex<Option<ChildStdin>>,
    waiting: Waiting,
    next_id: AtomicU64,
}

impl Client {
    /// Waits until the core is ready. Returns None if it does not get there.
    pub fn start(stdin: ChildStdin, stdout: ChildStdout, timeout: Duration) -> Option<Self> {
        let waiting: Waiting = Arc::new(Mutex::new(Some(HashMap::new())));
        let (ready, is_ready) = mpsc::channel();
        let shared = waiting.clone();
        thread::spawn(move || {
            listen(stdout, &shared, ready);
            // Drops the senders, which wakes everybody who still waits.
            shared.lock().unwrap().take();
        });
        is_ready.recv_timeout(timeout).ok()?;
        Some(Self { stdin: Mutex::new(Some(stdin)), waiting, next_id: AtomicU64::new(1) })
    }

    /// Sends a request and waits for the answer, which is JSON text.
    pub fn ask(&self, mut request: Map<String, Value>) -> Answer {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        request.insert("id".into(), id.into());
        let mut line = Value::Object(request).to_string();
        line.push('\n');

        let (tx, rx) = mpsc::channel();
        self.waiting.lock().unwrap().as_mut().ok_or(LOST)?.insert(id, tx);
        {
            let mut stdin = self.stdin.lock().unwrap();
            let stdin = stdin.as_mut().ok_or(LOST)?;
            stdin.write_all(line.as_bytes()).and_then(|_| stdin.flush()).map_err(|_| LOST)?;
        }
        rx.recv().map_err(|_| LOST)?
    }

    /// Tells the core to exit.
    pub fn close(&self) {
        self.stdin.lock().unwrap().take();
    }
}

fn listen(stdout: impl Read, waiting: &Waiting, ready: mpsc::Sender<()>) {
    let mut lines = BufReader::new(stdout).split(b'\n').map_while(Result::ok);
    // A server's shell profile may print something first.
    if !lines.any(|line| line.ends_with(READY)) {
        return;
    }
    let _ = ready.send(());
    for line in lines {
        let Ok(reply) = serde_json::from_slice::<Reply>(&line) else { continue };
        let sender = waiting.lock().unwrap().as_mut().and_then(|w| w.remove(&reply.id));
        let answer = match (reply.ok, reply.err) {
            (_, Some(message)) => Err(message),
            (Some(value), None) => Ok(String::from(Box::<str>::from(value))),
            (None, None) => Ok("null".into()),
        };
        if let Some(sender) = sender {
            let _ = sender.send(answer);
        }
    }
}
