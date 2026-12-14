# GitPort

A git client for macOS that shows repos on this Mac and on your servers side by side.

Servers need only ssh and git. GitPort copies a small core (600 KB) to `~/.cache/gitport`
and talks to it through the ssh connection. It opens no ports, and nothing keeps running
on the server after you disconnect.

Keys: ⌘1 / ⌘2 / ⌘3 views · ⌘+ / ⌘− / ⌘0 zoom · ⌘↩ commit · Esc closes a commit

## Build

    scripts/build-core.sh    # once, and after changing core/
    pnpm install
    cargo tauri dev          # or: cargo tauri build --bundles app

## Test

    (cd core && cargo test)  # the core against real repos
    pnpm test                # graph layout and zoom
    scripts/test-ssh.sh      # the ssh path against a throwaway sshd in Docker

## Layout

- `core/` answers questions about repos by running git; one JSON object per line
- `src-tauri/` connects to the cores, on this Mac or over ssh, and reconnects
- `src/` the interface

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
