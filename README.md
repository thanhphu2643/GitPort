<div align="center">
  <img src="docs/icon.png" width="112" alt="">
  <h1>GitPort</h1>
  <p><b>A git client for the repos on your computer and on your servers, side by side.</b></p>
  <p>
    <a href="https://github.com/thanhphu2643/GitPort/releases/latest"><img src="https://img.shields.io/github/v/release/thanhphu2643/GitPort?color=3fb8a4" alt="Latest release"></a>
    <a href="https://github.com/thanhphu2643/GitPort/releases"><img src="https://img.shields.io/github/downloads/thanhphu2643/GitPort/total?color=3fb8a4" alt="Downloads"></a>
    <img src="https://img.shields.io/badge/macOS%20%7C%20Linux%20%7C%20Windows-555" alt="macOS, Linux, Windows">
    <a href="#license"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-555" alt="License: PolyForm Noncommercial"></a>
  </p>
  <p><a href="#download"><b>Download</b></a> · <a href="#features">Features</a> · <a href="#servers">Servers</a> · <a href="#build-from-source">Build</a> · <a href="#contributing">Contributing</a></p>
</div>

![The commit graph of a repo on a server](docs/commits.png)

Code often changes on a server: a dev machine, a build box, a staging host. GitPort shows those
repos next to your local ones, live, with the same graph, diffs and buttons. The server needs
only ssh and git.

## Features

- **Local and remote repos in one list**, with the number of changed files and of commits to push and pull
- **Commit graph** with branches, tags and stashes; a click opens a commit in place
- **Diffs** with syntax colours, for commits and for uncommitted changes, with a file list you can resize or hide
- **Commit** only the files you pick, **pull**, **push** and **fetch**; when both sides have new commits, choose to merge, rebase or take the remote version, with a warning if its history was rewritten
- **Stash or discard** all changes or only the files you pick, with undo; a fetch runs by itself in the background
- **Commit menu**: edit the message of the last commit or undo it, create a branch or tag, cherry-pick, revert, reset or switch to a commit; pop, apply or drop a stash; abort a cherry-pick, revert or merge that stopped at a conflict
- **Branches**: how far each is ahead or behind, switch, create, delete with undo, and a cleanup of local branches whose remote is gone
- **Search** messages, authors, hashes, branches and file names
- **Clone and create** repos, also on a server
- **Reconnects** by itself when the network comes back
- **Keyboard**: ⌘1–3 for the views, ⌘F to search, ↑ ↓ through files, Esc to go back
- **Settings** (⌘,) for background fetch, the view a repo opens on, zoom, diff text size, commit times, animations and how long notices stay

| Diffs | Branches |
| --- | --- |
| ![A diff](docs/diff.png) | ![The branch page](docs/branches.png) |

## Download

| System | File | Needs |
| --- | --- | --- |
| **macOS** | [GitPort-macos-arm64.dmg](https://github.com/thanhphu2643/GitPort/releases/latest/download/GitPort-macos-arm64.dmg) | macOS 12 or later, Apple silicon |
| **Linux** | [GitPort-linux-amd64.deb](https://github.com/thanhphu2643/GitPort/releases/latest/download/GitPort-linux-amd64.deb) | Ubuntu 22.04, Debian 12 or later, x86-64 |
| **Windows** | [GitPort-windows-x64-setup.exe](https://github.com/thanhphu2643/GitPort/releases/latest/download/GitPort-windows-x64-setup.exe) | Windows 10 or later, 64-bit, [Git for Windows](https://git-scm.com/download/win) |

All versions and their checksums are on the [releases page](https://github.com/thanhphu2643/GitPort/releases).

### Install

The packages are not signed with a paid developer certificate, so macOS and Windows ask for
confirmation the first time.

- **macOS**: open the `.dmg` and drag GitPort to Applications. If macOS refuses to open it, go to
  *System Settings → Privacy & Security* and choose *Open Anyway*. Git comes with Apple's command
  line tools: `xcode-select --install`.
- **Linux**: `sudo apt install ./GitPort-linux-amd64.deb`
- **Windows**: run the installer. If SmartScreen appears, choose *More info → Run anyway*.

To check a download, compare `shasum -a 256 <file>` (Windows: `certutil -hashfile <file> SHA256`)
with `SHA256SUMS.txt` on the releases page.

> [!NOTE]
> GitPort is developed on macOS. The Windows version has not yet been run on a Windows machine,
> so [reports](https://github.com/thanhphu2643/GitPort/issues) are very welcome.

## Servers

Click **+** at the top left and enter what you would type after `ssh`, such as `me@192.168.1.10`,
`me@host:2222`, or a name from `~/.ssh/config`. Keys, agents and jump hosts work as they do in a
terminal, because GitPort uses your own `ssh`. If a password is needed, a dialog asks for it; ssh
gets the answer directly, and GitPort does not store it.

GitPort copies a small helper (about 600 KB) to `~/.cache/gitport` on the server and talks to it
through the ssh session. It opens no ports, and nothing keeps running after you disconnect.
Servers can run Linux (x86-64 or ARM64) or macOS on Apple silicon.

## Keys

On Linux and Windows use Ctrl in place of ⌘.

| Keys | |
| --- | --- |
| ⌘1 · ⌘2 · ⌘3 | Changes, Commits, Search |
| ⌘O · ⌘N · ⇧⌘N | Open, clone, create a repo |
| ⌘↩ | Commit |
| ⌘+ · ⌘− · ⌘0 | Zoom |
| Esc | Close a diff or commit |

## Build from source

Needs [Rust](https://rustup.rs), [Node](https://nodejs.org) with [pnpm](https://pnpm.io), and the
[Tauri CLI](https://tauri.app). The scripts expect a Mac with Apple silicon.

```sh
scripts/build-core.sh      # the helper, for this Mac and for servers
node scripts/licenses.mjs  # the licences of the packages we use
pnpm install
cargo tauri dev            # or: cargo tauri build --bundles app
```

`scripts/build-packages.sh` builds the packages for all three systems; it needs Docker.

### Test

```sh
(cd core && cargo test)    # the helper against real repos
pnpm test                  # graph layout and zoom
scripts/test-ssh.sh        # the ssh path against a throwaway sshd in Docker
```

### Layout

- `core/`: the helper; answers questions about repos by running git, one JSON object per line
- `src-tauri/`: connects to helpers, on this computer or over ssh, and reconnects
- `src/`: the interface (React)

## Contributing

GitPort is meant to grow with the help of its community. Bug reports, ideas and pull requests
are all welcome. [@thanhphu2643](https://github.com/thanhphu2643) reviews and merges the pull
requests. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

## License

Free for everyone to use, also at work. Not for sale: you may not sell GitPort or use its
code in a commercial product. You may change it and share it noncommercially.

The terms are the [PolyForm Noncommercial License 1.0.0](LICENSE.md) plus an
[additional permission for use at work](NOTICE.md). The source is available, but this is
not an open source license as the OSI defines it.
