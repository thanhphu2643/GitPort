#!/usr/bin/env bash
# Builds the packages for macOS, Linux and Windows into release/ on an Apple Silicon Mac.
# Needs Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$HOME/Library/Caches/gitport/target}
rm -rf release; mkdir -p release src-tauri/resources/windows

scripts/build-core.sh
node scripts/licenses.mjs
# The build folders keep the packages of earlier versions.
rm -rf "$CARGO_TARGET_DIR/release/bundle/dmg"
# CI=true: do not script Finder to arrange the window of the disk image.
CI=true cargo tauri build --bundles dmg
cp "$CARGO_TARGET_DIR"/release/bundle/dmg/*.dmg release/

# Runs a script in one of the images. dist/ was built above, so they need no node.
in_container() {
  docker build --platform linux/amd64 --target "$1" -t "gitport-build-$1" -f scripts/build.Dockerfile scripts
  docker run --rm --platform linux/amd64 -v "$PWD:/src" -w /src -v gitport-target:/target -v gitport-cargo:/opt/cargo/registry \
    -e CONFIG='{"build":{"beforeBuildCommand":""}}' "gitport-build-$1" bash -euc "$2"
}
in_container linux '
  rm -rf /target/linux/release/bundle/deb
  cargo tauri build --config "$CONFIG" --bundles deb
  cp /target/linux/release/bundle/deb/*.deb release/'
in_container windows '
  rm -rf /target/windows/x86_64-pc-windows-gnu/release/bundle/nsis
  (cd core && cargo build --release --locked --target x86_64-pc-windows-gnu)
  cp /target/windows/x86_64-pc-windows-gnu/release/gitport-core.exe src-tauri/resources/windows/
  cargo tauri build --config "$CONFIG" --bundles nsis --target x86_64-pc-windows-gnu
  cp /target/windows/x86_64-pc-windows-gnu/release/bundle/nsis/*.exe release/'

# Names without a version, so that links to the latest release keep working.
cd release
mv ./*.dmg GitPort-macos-arm64.dmg
mv ./*.deb GitPort-linux-amd64.deb
mv ./*.exe GitPort-windows-x64-setup.exe
shasum -a 256 GitPort-* | tee SHA256SUMS.txt
