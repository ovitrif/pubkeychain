#!/bin/bash
# Packs the built app (with the `pkc` CLI bundled inside Contents/MacOS/) into a
# drag-to-Applications .dmg without scripting Finder.
# Run after: cargo build --release --bin pkc && pnpm -C ui exec tauri build --bundles app
set -euo pipefail
cd "$(dirname "$0")/../.."
app=target/release/bundle/macos/Pubkeychain.app
cargo build --release --locked --bin pkc
install -m 0755 target/release/pkc "$app/Contents/MacOS/pkc"
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
out=target/release/bundle/dmg/Pubkeychain_${version}_$(uname -m).dmg
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -R "$app" "$stage/"
codesign --force --deep --sign - "$stage/Pubkeychain.app"
ln -s /Applications "$stage/Applications"
mkdir -p "$(dirname "$out")"
hdiutil create -quiet -volname Pubkeychain -srcfolder "$stage" -ov -format UDZO "$out"
echo "$out"
