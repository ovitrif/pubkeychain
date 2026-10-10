#!/bin/bash
# Packs the built app into a drag-to-Applications .dmg without scripting Finder.
# Run after: pnpm -C ui exec tauri build --bundles app
set -euo pipefail
cd "$(dirname "$0")/../.."
app=target/release/bundle/macos/Pubkeychain.app
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
out=target/release/bundle/dmg/Pubkeychain_${version}_$(uname -m).dmg
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -R "$app" "$stage/"
ln -s /Applications "$stage/Applications"
mkdir -p "$(dirname "$out")"
hdiutil create -quiet -volname Pubkeychain -srcfolder "$stage" -ov -format UDZO "$out"
echo "$out"
