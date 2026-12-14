pub mod askpass;
mod client;
mod connection;

use connection::{Connection, Target};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

const LOCAL: &str = "local";

#[derive(Clone, Serialize, Deserialize)]
struct Host {
    id: String,
    /// Empty for this Mac, otherwise what to pass to ssh.
    #[serde(default)]
    address: String,
    #[serde(default)]
    repos: Vec<String>,
}

#[derive(Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
enum Status {
    #[default]
    Offline,
    Connecting,
    Connected,
    /// Lost; trying again without the user.
    Retrying { message: String },
    /// Stopped until the user connects.
    Failed { message: String },
}

#[derive(Default)]
struct Link {
    status: Status,
    connection: Option<Arc<Connection>>,
    /// Goes up on every connect and disconnect, which tells an older supervisor to stop.
    generation: u64,
}

struct App {
    cores: PathBuf,
    config: PathBuf,
    hosts: Mutex<Vec<Host>>,
    links: Mutex<HashMap<String, Link>>,
}

#[derive(Clone, Serialize)]
struct HostView {
    #[serde(flatten)]
    host: Host,
    status: Status,
    home: String,
}

impl App {
    fn view(&self) -> Vec<HostView> {
        let hosts = self.hosts.lock().unwrap().clone();
        let links = self.links.lock().unwrap();
        hosts
            .into_iter()
            .map(|host| {
                let link = links.get(&host.id);
                HostView {
                    status: link.map(|l| l.status.clone()).unwrap_or_default(),
                    home: link.and_then(|l| l.connection.as_ref()).map(|c| c.home.clone()).unwrap_or_default(),
                    host,
                }
            })
            .collect()
    }

    fn edit_hosts(&self, edit: impl FnOnce(&mut Vec<Host>)) -> Result<(), String> {
        let mut hosts = self.hosts.lock().unwrap();
        edit(&mut hosts);
        let text = serde_json::to_string_pretty(&*hosts).map_err(|e| e.to_string())?;
        let temp = self.config.with_extension("tmp");
        fs::write(&temp, text).and_then(|_| fs::rename(&temp, &self.config)).map_err(|e| format!("Could not save settings: {e}"))
    }

    fn connection(&self, id: &str) -> Result<Arc<Connection>, String> {
        let links = self.links.lock().unwrap();
        links.get(id).and_then(|l| l.connection.clone()).ok_or_else(|| "Not connected".to_string())
    }

    /// Stores a supervisor's news, unless a newer connect or disconnect replaced it.
    fn set(&self, id: &str, generation: u64, status: Status, connection: Option<Arc<Connection>>) -> bool {
        let mut links = self.links.lock().unwrap();
        match links.get_mut(id) {
            Some(link) if link.generation == generation => {
                link.status = status;
                link.connection = connection;
                true
            }
            _ => false,
        }
    }

    fn is_current(&self, id: &str, generation: u64) -> bool {
        self.links.lock().unwrap().get(id).is_some_and(|l| l.generation == generation)
    }
}

fn changed(app: &AppHandle) {
    let _ = app.emit("hosts", app.state::<App>().view());
}

fn load_hosts(config: &PathBuf) -> Vec<Host> {
    let mut hosts: Vec<Host> = match fs::read_to_string(config) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|_| {
            // Keep a file we cannot read instead of overwriting it.
            let _ = fs::rename(config, config.with_extension("broken.json"));
            Vec::new()
        }),
        Err(_) => Vec::new(),
    };
    if !hosts.iter().any(|h| h.id == LOCAL) {
        hosts.insert(0, Host { id: LOCAL.into(), address: String::new(), repos: Vec::new() });
    }
    hosts
}

/// Opens a connection and keeps it open until a disconnect or a newer connect.
fn supervise(app: AppHandle, host: Host, mut interactive: bool) {
    let generation = {
        let state = app.state::<App>();
        let mut links = state.links.lock().unwrap();
        let link = links.entry(host.id.clone()).or_default();
        link.generation += 1;
        link.status = Status::Connecting;
        link.connection = None;
        link.generation
    };
    changed(&app);

    thread::spawn(move || {
        let state = app.state::<App>();
        let mut delay = 1;
        loop {
            let result = if host.id == LOCAL {
                connection::open_local(&state.cores)
            } else {
                match Target::parse(&host.address) {
                    Ok(target) => connection::open_ssh(&state.cores, &target, interactive),
                    Err(message) => Err(connection::ConnectError { message, needs_user: true }),
                }
            };
            interactive = false;

            let message = match result {
                Ok(connection) => {
                    let connection = Arc::new(connection);
                    let opened = Instant::now();
                    if !state.set(&host.id, generation, Status::Connected, Some(connection.clone())) {
                        return;
                    }
                    changed(&app);
                    while connection.is_alive() {
                        thread::sleep(Duration::from_millis(300));
                        if !state.is_current(&host.id, generation) {
                            return;
                        }
                    }
                    if opened.elapsed() > Duration::from_secs(30) {
                        delay = 1;
                    }
                    "Connection lost".to_string()
                }
                Err(error) if error.needs_user => {
                    state.set(&host.id, generation, Status::Failed { message: error.message }, None);
                    changed(&app);
                    return;
                }
                Err(error) => error.message,
            };

            if !state.set(&host.id, generation, Status::Retrying { message }, None) {
                return;
            }
            changed(&app);
            let until = Instant::now() + Duration::from_secs(delay);
            while Instant::now() < until {
                thread::sleep(Duration::from_millis(200));
                if !state.is_current(&host.id, generation) {
                    return;
                }
            }
            delay = (delay * 2).min(30);
        }
    });
}

#[tauri::command]
fn hosts(state: State<App>) -> Vec<HostView> {
    state.view()
}

#[tauri::command]
fn connect(app: AppHandle, state: State<App>, id: String) -> Result<(), String> {
    let host = state.hosts.lock().unwrap().iter().find(|h| h.id == id).cloned();
    supervise(app, host.ok_or("Unknown server")?, true);
    Ok(())
}

fn drop_link(state: &App, id: &str) {
    let connection = state.links.lock().unwrap().get_mut(id).and_then(|link| {
        link.generation += 1;
        link.status = Status::Offline;
        link.connection.take()
    });
    // Closing waits for processes, so do it outside the lock and off the main thread.
    thread::spawn(move || drop(connection));
}

#[tauri::command]
fn disconnect(app: AppHandle, state: State<App>, id: String) {
    drop_link(&state, &id);
    changed(&app);
}

#[tauri::command]
fn add_host(app: AppHandle, state: State<App>, address: String) -> Result<String, String> {
    let address = address.trim().trim_start_matches("ssh ").trim().to_string();
    Target::parse(&address)?;
    if state.hosts.lock().unwrap().iter().any(|h| h.address == address) {
        return Err("This server is already in the list".into());
    }
    let host = Host { id: address.clone(), address, repos: Vec::new() };
    state.edit_hosts(|hosts| hosts.push(host.clone()))?;
    let id = host.id.clone();
    supervise(app, host, true);
    Ok(id)
}

#[tauri::command]
fn remove_host(app: AppHandle, state: State<App>, id: String) -> Result<(), String> {
    if id == LOCAL {
        return Err("This computer cannot be removed".into());
    }
    drop_link(&state, &id);
    state.edit_hosts(|hosts| hosts.retain(|h| h.id != id))?;
    changed(&app);
    Ok(())
}

#[tauri::command]
fn set_repos(app: AppHandle, state: State<App>, id: String, repos: Vec<String>) -> Result<(), String> {
    state.edit_hosts(|hosts| {
        if let Some(host) = hosts.iter_mut().find(|h| h.id == id) {
            host.repos = repos;
        }
    })?;
    changed(&app);
    Ok(())
}

/// Passes a request on to the core of a host; returns its JSON answer as text.
#[tauri::command]
async fn ask(app: AppHandle, id: String, request: Map<String, Value>) -> Result<String, String> {
    let connection = app.state::<App>().connection(&id)?;
    tauri::async_runtime::spawn_blocking(move || connection.ask(request)).await.map_err(|e| e.to_string())?
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let cores = app.path().resource_dir()?.join("resources/core");
            connection::make_executable(&cores.join("darwin-arm64"));
            let dir = app.path().app_config_dir()?;
            fs::create_dir_all(&dir)?;
            let config = dir.join("hosts.json");
            let hosts = load_hosts(&config);
            app.manage(App {
                cores,
                config,
                hosts: Mutex::new(hosts.clone()),
                links: Mutex::default(),
            });
            for host in hosts {
                // Not interactive: no password dialogs just because the app was opened.
                supervise(app.handle().clone(), host, false);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            hosts, connect, disconnect, add_host, remove_host, set_repos, ask
        ])
        .build(tauri::generate_context!())
        .expect("error while building GitPort")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                let links: Vec<_> = app.state::<App>().links.lock().unwrap().drain().collect();
                drop(links);
            }
        });
}
