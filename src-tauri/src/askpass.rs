//! SSH_ASKPASS helper: shows ssh's question (password, passphrase, new host key) as a
//! native dialog. The answer goes straight to ssh; the app never sees or stores it.
//!
//! The prompt is always passed as data, never spliced into a script.

use crate::connection::quiet;
use std::process::{exit, Command};

pub fn run() -> ! {
    // "none" is only a notice, such as "touch your security key".
    if std::env::var("SSH_ASKPASS_PROMPT").as_deref() == Ok("none") {
        exit(0);
    }
    let prompt = std::env::args().nth(1).unwrap_or_default();
    let confirm = prompt.contains("(yes/no");
    match quiet(&mut dialog(&prompt, confirm)).output() {
        Ok(o) if o.status.success() => {
            if confirm {
                println!("yes");
            } else {
                print!("{}", String::from_utf8_lossy(&o.stdout));
            }
            exit(0)
        }
        _ => exit(1),
    }
}

/// A command that prints the secret, or only succeeds when confirmed. It fails on Cancel.
#[cfg(target_os = "macos")]
fn dialog(prompt: &str, confirm: bool) -> Command {
    const SECRET: &str = r#"on run argv
  set r to display dialog (item 1 of argv) default answer "" with hidden answer with title "GitPort" buttons {"Cancel", "OK"} default button "OK" cancel button "Cancel"
  return text returned of r
end run"#;
    const CONFIRM: &str = r#"on run argv
  display dialog (item 1 of argv) with title "GitPort" buttons {"Cancel", "Trust"} default button "Cancel" cancel button "Cancel" with icon caution
end run"#;
    let mut command = Command::new("/usr/bin/osascript");
    command.args(["-e", if confirm { CONFIRM } else { SECRET }, "--", prompt]);
    command
}

#[cfg(target_os = "linux")]
fn dialog(prompt: &str, confirm: bool) -> Command {
    let mut command = Command::new("zenity");
    if confirm {
        command.args(["--question", "--no-markup", "--default-cancel", "--ok-label=Trust", "--cancel-label=Cancel"]);
    } else {
        command.args(["--entry", "--hide-text"]);
    }
    command.arg("--title=GitPort").arg(format!("--text={prompt}"));
    command
}

#[cfg(windows)]
fn dialog(prompt: &str, confirm: bool) -> Command {
    const SECRET: &str = r#"
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$form = New-Object System.Windows.Forms.Form -Property @{ Text = 'GitPort'; Width = 440; Height = 190; FormBorderStyle = 'FixedDialog'; StartPosition = 'CenterScreen'; TopMost = $true; MaximizeBox = $false; MinimizeBox = $false }
$label = New-Object System.Windows.Forms.Label -Property @{ Text = $env:GITPORT_PROMPT; Left = 16; Top = 14; Width = 392; Height = 46; UseMnemonic = $false }
$box = New-Object System.Windows.Forms.TextBox -Property @{ Left = 16; Top = 66; Width = 392; UseSystemPasswordChar = $true }
$ok = New-Object System.Windows.Forms.Button -Property @{ Text = 'OK'; Left = 244; Top = 104; DialogResult = 'OK' }
$cancel = New-Object System.Windows.Forms.Button -Property @{ Text = 'Cancel'; Left = 332; Top = 104; DialogResult = 'Cancel' }
$form.Controls.AddRange(@($label, $box, $ok, $cancel))
$form.AcceptButton = $ok
$form.CancelButton = $cancel
$form.Add_Shown({ $form.Activate(); $box.Focus() })
if ($form.ShowDialog() -ne 'OK') { exit 1 }
[Console]::Out.WriteLine($box.Text)
"#;
    const CONFIRM: &str = r#"
Add-Type -AssemblyName System.Windows.Forms
$answer = [System.Windows.Forms.MessageBox]::Show($env:GITPORT_PROMPT, 'GitPort', 'YesNo', 'Warning', 'Button2')
if ($answer -ne 'Yes') { exit 1 }
"#;
    let mut command = Command::new("powershell.exe");
    command.args(["-NoProfile", "-STA", "-Command", if confirm { CONFIRM } else { SECRET }]);
    command.env("GITPORT_PROMPT", prompt);
    command
}
