fn main() {
    // ssh runs this same binary to ask for passwords, see askpass.rs.
    if std::env::var_os("GITPORT_ASKPASS").is_some() {
        gitport_lib::askpass::run();
    }
    gitport_lib::run();
}
