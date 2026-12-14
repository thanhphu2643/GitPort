// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // ssh runs this same binary to ask for passwords, see askpass.rs.
    if std::env::var_os("GITPORT_ASKPASS").is_some() {
        gitport_lib::askpass::run();
    }
    gitport_lib::run();
}
