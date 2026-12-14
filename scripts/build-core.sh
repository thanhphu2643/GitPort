#!/usr/bin/env bash
# Builds core/ for this Mac and for Linux servers (static musl; no Docker or cross compiler).
set -euo pipefail
cd "$(dirname "$0")/../core"
OUT=$PWD/../src-tauri/resources/core
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$HOME/Library/Caches/gitport/target}

rustup target add aarch64-apple-darwin x86_64-unknown-linux-musl aarch64-unknown-linux-musl
# Use rustup's toolchain: a Homebrew rustc has no other targets.
TOOLCHAIN_BIN=$(dirname "$(rustup which rustc)")
export RUSTC=$TOOLCHAIN_BIN/rustc
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld

mkdir -p "$OUT"
build() {
  "$TOOLCHAIN_BIN/cargo" build --release --target "$1"
  install -m 755 "$CARGO_TARGET_DIR/$1/release/gitport-core" "$OUT/$2"
}
build aarch64-apple-darwin darwin-arm64
build x86_64-unknown-linux-musl linux-x86_64
build aarch64-unknown-linux-musl linux-aarch64
ls -lh "$OUT"
