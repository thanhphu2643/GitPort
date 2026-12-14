//! SSH_ASKPASS helper: shows ssh's question (password, passphrase, new host key) as a
//! native dialog. The answer goes straight to ssh; the app never sees or stores it.

use std::process::{exit, Command};

const SECRET: &str = r#"on run argv
  set r to display dialog (item 1 of argv) default answer "" with hidden answer with title "GitPort" buttons {"Cancel", "OK"} default button "OK" cancel button "Cancel"
  return text returned of r
end run"#;

const CONFIRM: &str = r#"on run argv
  display dialog (item 1 of argv) with title "GitPort" buttons {"Cancel", "Trust"} default button "Cancel" cancel button "Cancel" with icon caution
  return "yes"
end run"#;

pub fn run() -> ! {
    // "none" is only a notice, such as "touch your security key".
    if std::env::var("SSH_ASKPASS_PROMPT").as_deref() == Ok("none") {
        exit(0);
    }
    let prompt = std::env::args().nth(1).unwrap_or_default();
    let script = if prompt.contains("(yes/no") { CONFIRM } else { SECRET };
    // The prompt is passed as an argument, never spliced into the script.
    let out = Command::new("/usr/bin/osascript").args(["-e", script, "--", &prompt]).output();
    match out {
        Ok(o) if o.status.success() => {
            print!("{}", String::from_utf8_lossy(&o.stdout));
            exit(0)
        }
        _ => exit(1),
    }
}
