# Builds the .deb (target "linux") and the Windows installer (target "windows").
# Used by scripts/build-packages.sh.

# Ubuntu 22.04 is the oldest with webkit2gtk 4.1, so the .deb also runs on newer systems.
FROM ubuntu:22.04 AS linux
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl file git pkg-config libssl-dev \
    libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev \
    && rm -rf /var/lib/apt/lists/*
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH CARGO_TARGET_DIR=/target/linux
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal
ARG TAURI_CLI=2.12.4
RUN curl -fsSL https://github.com/tauri-apps/tauri/releases/download/tauri-cli-v$TAURI_CLI/cargo-tauri-x86_64-unknown-linux-gnu.tgz | tar -xz -C /opt/cargo/bin

# Tauri's installer needs a newer NSIS than Ubuntu 22.04 has.
FROM debian:trixie-slim AS windows
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential ca-certificates file git mingw-w64 nsis p7zip-full \
    && rm -rf /var/lib/apt/lists/*
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH CARGO_TARGET_DIR=/target/windows
COPY --from=linux /opt /opt
RUN rustup target add x86_64-pc-windows-gnu
